"""Full NVIDIA CUDA backend for PenGPT handwriting and sketch inference.

Implements the exact PenGPT transformer + CLIP word encoder + stroke decoder
on PyTorch CUDA tensors, keeping weights, rotary tables, and KV buffers in VRAM.
"""

from __future__ import annotations

import io
import json
import math
import os
import re
import sys
import unicodedata
import zipfile
from pathlib import Path

DIRECTIONS = [(1, 0), (1, 1), (0, 1), (-1, 1), (-1, 0), (-1, -1), (0, -1), (1, -1)]
DOWN, UP, N_BASE, EPS = 8, 9, 10, 1.1920929e-7
SPLIT_RE = re.compile(r"'s|'t|'re|'ve|'m|'ll|'d|[A-Za-z]+|[0-9]|[^\sA-Za-z0-9]+")


def check_cuda():
    try:
        import torch  # type: ignore

        return {
            "torch": True,
            "cuda": bool(torch.cuda.is_available()),
            "device": torch.cuda.get_device_name(0) if torch.cuda.is_available() else "cpu",
        }
    except Exception as exc:  # pragma: no cover - optional GPU runtime
        return {"torch": False, "cuda": False, "error": str(exc)}


if __name__ == "__main__" and "--probe" in sys.argv:
    print(json.dumps(check_cuda()))
    sys.exit(0)


import numpy as np
import torch
import torch.nn.functional as F


def _load_section(npz_path: Path, prefix: str) -> dict[str, np.ndarray]:
    out: dict[str, np.ndarray] = {}
    target = f"{prefix}/"
    with zipfile.ZipFile(npz_path, "r") as zf:
        for name in zf.namelist():
            if not name.startswith(target) or not name.endswith(".npy"):
                continue
            out[name[len(target) : -4]] = np.load(io.BytesIO(zf.read(name)), allow_pickle=False)
    return out


def _rms(x: torch.Tensor) -> torch.Tensor:
    return x * torch.rsqrt((x * x).mean(dim=-1, keepdim=True) + EPS)


def _headnorm(x: torch.Tensor, weight: torch.Tensor, n_head: int) -> torch.Tensor:
    # x: [S, C] -> reshape [S, H, hd]
    S, C = x.shape
    hd = C // n_head
    v = x.view(S, n_head, hd)
    v = v * torch.rsqrt((v * v).mean(dim=-1, keepdim=True) + EPS) * weight.view(1, 1, hd)
    return v.view(S, C)


def _rotate(x: torch.Tensor, cos: torch.Tensor, sin: torch.Tensor, n_head: int) -> torch.Tensor:
    S, C = x.shape
    hd = C // n_head
    half = hd // 2
    v = x.view(S, n_head, hd)
    a, b = v[..., :half], v[..., half:]
    return torch.cat([a * cos + b * sin, b * cos - a * sin], dim=-1).view(S, C)


def _mulberry(seed: int):
    a = seed & 0xFFFFFFFF

    def rng():
        nonlocal a
        a = (a + 0x6D2B79F5) & 0xFFFFFFFF
        t = ((a ^ (a >> 15)) * (1 | a)) & 0xFFFFFFFF
        t = (t + ((t ^ (t >> 7)) * (61 | t)) ^ t) & 0xFFFFFFFF
        return ((t ^ (t >> 14)) & 0xFFFFFFFF) / 4294967296.0

    return rng


def _corners(pts: list[list[float]], tol: float) -> list[list[float]]:
    keep = {0, len(pts) - 1}
    todo = [(0, len(pts) - 1)]
    while todo:
        i, j = todo.pop()
        dx, dy = pts[j][0] - pts[i][0], pts[j][1] - pts[i][1]
        l2 = dx * dx + dy * dy
        far, at = tol, -1
        for k in range(i + 1, j):
            px, py = pts[k][0] - pts[i][0], pts[k][1] - pts[i][1]
            t = max(0.0, min(1.0, (px * dx + py * dy) / l2)) if l2 else 0.0
            d = math.hypot(px - t * dx, py - t * dy)
            if d > far:
                far, at = d, k
        if at >= 0:
            todo.append((i, at))
            todo.append((at, j))
            keep.add(at)
    return [pts[k] for k in sorted(keep)]


def _chaikin(c: list[list[float]], closed: bool = False, times: int = 4) -> list[list[float]]:
    for _ in range(times):
        if len(c) <= 2:
            break
        cut: list[list[float]] = []
        edges = len(c) if closed else len(c) - 1
        for i in range(edges):
            a, b = c[i], c[(i + 1) % len(c)]
            cut.append([0.75 * a[0] + 0.25 * b[0], 0.75 * a[1] + 0.25 * b[1]])
            cut.append([0.25 * a[0] + 0.75 * b[0], 0.25 * a[1] + 0.75 * b[1]])
        if not closed:
            cut[0], cut[-1] = c[0], c[-1]
        c = cut
    return [*c, c[0]] if closed else c


def _lengths(c: list[list[float]]) -> list[float]:
    out = [0.0]
    for i in range(1, len(c)):
        out.append(out[-1] + math.hypot(c[i][0] - c[i - 1][0], c[i][1] - c[i - 1][1]))
    return out


def _resample(c: list[list[float]], n: int) -> list[list[float]]:
    L = _lengths(c)
    out: list[list[float]] = []
    i = 0
    for k in range(n + 1):
        t = L[-1] * k / n
        while i < len(c) - 2 and L[i + 1] < t:
            i += 1
        span = L[i + 1] - L[i]
        f = min(1.0, (t - L[i]) / span) if span > 0 else 0.0
        out.append([c[i][0] + f * (c[i + 1][0] - c[i][0]), c[i][1] + f * (c[i + 1][1] - c[i][1])])
    return out


def _curve(s: list[list[float]], grid: float) -> list[list[float]]:
    u = [q for i, q in enumerate(s) if i == 0 or q[0] != s[i - 1][0] or q[1] != s[i - 1][1]]
    if not grid or len(u) < 3:
        return s
    c = _corners(u, grid / 2)
    m = len(c)

    def by(a, b):
        return (b[0] - a[0], b[1] - a[1])

    def sharp(a, b):
        return a[0] * b[0] + a[1] * b[1] <= -0.5 * math.sqrt((a[0] ** 2 + a[1] ** 2) * (b[0] ** 2 + b[1] ** 2))

    cuts = [0] + [k for k in range(1, m - 1) if sharp(by(c[k - 1], c[k]), by(c[k], c[k + 1]))] + [m - 1]
    gap = by(c[0], c[-1])
    loop = m > 4 and len(cuts) == 2 and math.hypot(gap[0], gap[1]) < grid and not sharp(by(c[-2], c[0]), by(c[0], c[1]))
    pieces = [_chaikin(c[:-1], True)] if loop else [_chaikin(c[cuts[i] : k + 1]) for i, k in enumerate(cuts[1:])]
    ends: list[float] = []
    for q in pieces:
        ends.append((ends[-1] if ends else 0.0) + _lengths(q)[-1])
    total = ends[-1]
    if not total:
        return s
    n = [max(1, math.floor(e / total * (len(s) - 1) + 0.5) - (math.floor(ends[i - 1] / total * (len(s) - 1) + 0.5) if i else 0)) for i, e in enumerate(ends)]
    while sum(n) > len(s) - 1:
        idx = n.index(max(n))
        n[idx] -= 1
    out: list[list[float]] = []
    for i, q in enumerate(pieces):
        out.extend(_resample(q, n[i])[1 if i else 0 :])
    return out


class CudaWords:
    def __init__(self, z: dict[str, np.ndarray], device: torch.device, dtype: torch.dtype):
        self.device = device
        self.dtype = dtype
        meta = json.loads(str(z["meta"][0]))
        for k, v in meta.items():
            setattr(self, k, v)
        tok = json.loads(bytes(z["tokenizer"]).decode("utf-8"))
        self.ids = {t: i for i, t in enumerate(tok["vocab"])}
        self.ranks = {p: i for i, p in enumerate(tok["merges"])}
        seen = [b for b in range(256) if (33 <= b <= 126) or (161 <= b <= 172) or b >= 174]
        n = 0
        self.bytes_map = [chr(b) if b in seen else chr(256 + (n := n + 1) - 1) for b in range(256)]
        self.w: dict[str, torch.Tensor] = {}
        for k, a in z.items():
            if k in ("meta", "tokenizer") or k.endswith(".scale"):
                continue
            if a.ndim == 2:
                s = z[f"{k}.scale"]
                t = torch.from_numpy(a.astype(np.float32)).to(device=device) * torch.from_numpy(s.astype(np.float32)).to(device=device).unsqueeze(1)
                self.w[k] = t.to(dtype=dtype)
            else:
                self.w[k] = torch.from_numpy(a.astype(np.float32)).to(device=device, dtype=dtype)
        self.cache: dict[str, torch.Tensor] = {}

    def tokens(self, text: str) -> list[int]:
        out = [self.bos]
        norm_text = unicodedata.normalize("NFC", re.sub(r"\s+", " ", text)).lower()
        for word in SPLIT_RE.findall(norm_text):
            s = [self.bytes_map[b] for b in word.encode("utf-8")]
            s[-1] += "</w>"
            while len(s) > 1:
                best, at = math.inf, -1
                for i in range(len(s) - 1):
                    r = self.ranks.get(f"{s[i]} {s[i + 1]}", math.inf)
                    if r < best:
                        best, at = r, i
                if at < 0:
                    break
                a, b = s[at], s[at + 1]
                nxt: list[str] = []
                i = 0
                while i < len(s):
                    if i < len(s) - 1 and s[i] == a and s[i + 1] == b:
                        nxt.append(a + b)
                        i += 2
                    else:
                        nxt.append(s[i])
                        i += 1
                s = nxt
            out.extend(self.ids.get(u, self.eos) for u in s)
        return out[: self.positions - 1] + [self.eos]

    @torch.inference_mode()
    def encode(self, text: str) -> torch.Tensor:
        if text in self.cache:
            return self.cache[text]
        ids = self.tokens(text)
        idx = torch.tensor(ids, device=self.device, dtype=torch.long)
        pos = torch.arange(len(ids), device=self.device, dtype=torch.long)
        x = self.w["embeddings.token_embedding.weight"][idx] + self.w["embeddings.position_embedding.weight"][pos]
        T, C = x.shape
        H = self.n_head
        hd = C // H
        causal_mask = torch.triu(torch.full((T, T), float("-inf"), device=self.device, dtype=self.dtype), diagonal=1)
        for l in range(self.n_layer):
            p = f"encoder.layers.{l}."
            h = F.layer_norm(x, (C,), self.w[p + "layer_norm1.weight"], self.w[p + "layer_norm1.bias"], self.eps)
            q = F.linear(h, self.w[p + "self_attn.q_proj.weight"], self.w[p + "self_attn.q_proj.bias"]).view(T, H, hd).transpose(0, 1)
            k = F.linear(h, self.w[p + "self_attn.k_proj.weight"], self.w[p + "self_attn.k_proj.bias"]).view(T, H, hd).transpose(0, 1)
            v = F.linear(h, self.w[p + "self_attn.v_proj.weight"], self.w[p + "self_attn.v_proj.bias"]).view(T, H, hd).transpose(0, 1)
            att = F.softmax((q @ k.transpose(-2, -1)) * (hd ** -0.5) + causal_mask.unsqueeze(0), dim=-1) @ v
            y = x + F.linear(att.transpose(0, 1).contiguous().view(T, C), self.w[p + "self_attn.out_proj.weight"], self.w[p + "self_attn.out_proj.bias"])
            h2 = F.layer_norm(y, (C,), self.w[p + "layer_norm2.weight"], self.w[p + "layer_norm2.bias"], self.eps)
            m = F.linear(h2, self.w[p + "mlp.fc1.weight"], self.w[p + "mlp.fc1.bias"])
            m = F.gelu(m)
            x = y + F.linear(m, self.w[p + "mlp.fc2.weight"], self.w[p + "mlp.fc2.bias"])
        last = F.layer_norm(x[-1], (C,), self.w["final_layer_norm.weight"], self.w["final_layer_norm.bias"], self.eps)
        out = F.linear(last, self.w["head.weight"], self.w["head.bias"])
        out = F.normalize(out.float(), dim=-1).to(dtype=self.dtype)
        if len(self.cache) > 128:
            self.cache.pop(next(iter(self.cache)))
        self.cache[text] = out
        return out


class CudaPen:
    def __init__(self, z: dict[str, np.ndarray], device: torch.device, dtype: torch.dtype, encoder: CudaWords | None = None):
        self.device = device
        self.dtype = dtype
        self.encoder = encoder
        defaults = {"pen_rotary": False, "label_drop": 0, "hint": 0, "format": 1, "vector": 0}
        meta = json.loads(str(z["meta"][0]))
        for k, v in {**defaults, **meta}.items():
            setattr(self, k, v)
        self.writers = [str(w) for w in z["writers"]]
        m = z["merges"].tolist()
        n = N_BASE + len(m) // 3
        self.PAD, self.END, self.WORD, self.BOS = n, n + 1, n + 2, n + 3
        self.paths: list[list[tuple[int, int]]] = [[tuple(DIRECTIONS[i])] if i < 8 else [] for i in range(n + 4)]
        for i in range(0, len(m), 3):
            self.paths[m[i + 2]] = self.paths[m[i]] + self.paths[m[i + 1]]
        norm_paths: list[list[tuple[int, int]]] = []
        for path in self.paths:
            px, py = 0, 0
            acc: list[tuple[int, int]] = []
            for dx, dy in path:
                px += dx
                py += dy
                acc.append((px, py))
            norm_paths.append(acc)
        self.paths = norm_paths
        self.deltas = [p[-1] if p else (0, 0) for p in self.paths]

        self.w: dict[str, torch.Tensor] = {}
        for k, a in z.items():
            if k in ("meta", "merges", "writers") or k.endswith(".scale"):
                continue
            if a.ndim == 2:
                s = z[f"{k}.scale"]
                t = torch.from_numpy(a.astype(np.float32)).to(device=device) * torch.from_numpy(s.astype(np.float32)).to(device=device).unsqueeze(1)
                self.w[k] = t.to(dtype=dtype)
            else:
                self.w[k] = torch.from_numpy(a.astype(np.float32)).to(device=device, dtype=dtype)

        self.C = self.w["tok_emb.weight"].shape[1]
        self.hd = self.C // self.n_head
        half = self.hd // 2
        nq = self.hd >> 2
        mq = (half - nq) >> 1
        self.freq = torch.tensor([math.pi / (2 ** (k + 1)) for k in range(self.bands)], device=device, dtype=torch.float32)
        self.inv = torch.tensor([10000.0 ** -(2 * d / self.hd) for d in range(half)], device=device, dtype=torch.float32)
        self.seq_freq = torch.tensor([10000.0 ** -(k / nq) for k in range(nq)], device=device, dtype=torch.float32) if nq else torch.empty(0, device=device)
        self.pen_freq = torch.tensor([2 * math.pi / (4 * (128 ** (k / max(mq - 1, 1)))) for k in range(mq)], device=device, dtype=torch.float32) if mq else torch.empty(0, device=device)

    @torch.inference_mode()
    def _context(self, text: str, v: torch.Tensor):
        rows = [_rms(v).unsqueeze(0)]
        if self.vector:
            if text:
                assert self.encoder is not None
                told = self.encoder.encode(text)
                c = F.linear(told, self.w["ctx_proj.weight"]) + self.w["ctx_slot.weight"][0]
                for chunk in c.view(4, -1):
                    rows.append(_rms(chunk).unsqueeze(0))
        else:
            ids = [b + 1 for b in text.encode("utf-8")][: self.max_text_length - 4 * int(bool(self.hint))]
            if self.text_end:
                ids.append(257)
            if ids:
                idx = torch.tensor(ids, device=self.device, dtype=torch.long)
                pos = torch.arange(len(ids), device=self.device, dtype=torch.long)
                e = self.w["ctx_emb.weight"][idx] + self.w["ctx_pos_emb.weight"][pos]
                rows.append(_rms(e))
        ctx = torch.cat(rows, dim=0)
        C = self.C
        out = []
        for i in range(self.n_layer):
            p = f"blocks.{i}.cross_attn."
            kv = F.linear(ctx, self.w[p + "kv.weight"])
            k = _headnorm(kv[:, :C], self.w[p + "k_norm.weight"], self.n_head).view(-1, self.n_head, self.hd).transpose(0, 1)
            val = kv[:, C:].view(-1, self.n_head, self.hd).transpose(0, 1)
            out.append((k, val))
        return out

    @torch.inference_mode()
    def _rotary(self, t: int, px: int, py: int):
        if not self.pen_rotary:
            ang = float(t) * self.inv
        else:
            ang = torch.cat([float(t) * self.seq_freq, float(px) * self.pen_freq, float(py) * self.pen_freq])
        return torch.cos(ang).to(dtype=self.dtype).view(1, 1, -1), torch.sin(ang).to(dtype=self.dtype).view(1, 1, -1)

    @torch.inference_mode()
    def raw(self, text: str, writer: str = "", prefix: list[list[int]] | None = None, temperature: float = 0.0, seed: int = 0, guidance: float | None = None):
        rng = _mulberry(seed)
        pushed = guidance if guidance is not None else (2.0 if self.label_drop else 1.0)
        texts = [text, ""] if pushed != 1.0 else [text]
        S = len(texts)
        v = self.w["writer_emb.weight"][self.writers.index(writer)]
        cross = [self._context(t, v) for t in texts]
        seq = [self.BOS] + [tok for word in (prefix or []) for tok in [*word, self.WORD, self.WORD]]
        given = len(seq)
        n = min(self.max_seq_length, self.block_size)
        K = [torch.empty((S, self.n_head, n, self.hd), device=self.device, dtype=self.dtype) for _ in range(self.n_layer)]
        V = [torch.empty((S, self.n_head, n, self.hd), device=self.device, dtype=self.dtype) for _ in range(self.n_layer)]
        resid_s = self.w["resid_scale"]
        x0_s = self.w["x0_scale"]
        px = py = 0
        out_tokens: list[int] = []
        scale = self.hd ** -0.5

        for t in range(n - 1):
            dx, dy = self.deltas[seq[t]]
            px += dx
            py += dy
            e = self.w["tok_emb.weight"][seq[t]].clone()
            if self.bands:
                feats = torch.cat([torch.sin(px * self.freq), torch.cos(px * self.freq), torch.sin(py * self.freq), torch.cos(py * self.freq)]).to(dtype=self.dtype)
                e = e + F.linear(feats, self.w["pen_pos_proj.weight"])
            x0 = _rms(e).unsqueeze(0).expand(S, -1).contiguous()
            xs = x0.clone()
            cos, sin = self._rotary(t, px, py)

            for i in range(self.n_layer):
                bp = f"blocks.{i}."
                xs = resid_s[i] * xs + x0_s[i] * x0
                a = _rms(xs)
                q = _rotate(_headnorm(F.linear(a, self.w[bp + "attn.q.weight"]), self.w[bp + "attn.q_norm.weight"], self.n_head), cos, sin, self.n_head).view(S, self.n_head, 1, self.hd)
                kv = F.linear(a, self.w[bp + "attn.kv.weight"])
                k = _rotate(_headnorm(kv[:, : self.C], self.w[bp + "attn.k_norm.weight"], self.n_head), cos, sin, self.n_head).view(S, self.n_head, self.hd)
                K[i][:, :, t, :] = k
                V[i][:, :, t, :] = kv[:, self.C :].view(S, self.n_head, self.hd)
                kt = K[i][:, :, : t + 1, :]
                vt = V[i][:, :, : t + 1, :]
                att = F.softmax((q @ kt.transpose(-2, -1)) * scale, dim=-1) @ vt
                xs = xs + F.linear(att.view(S, self.C), self.w[bp + "attn.proj.weight"])

                cq = _headnorm(F.linear(_rms(xs), self.w[bp + "cross_attn.q.weight"]), self.w[bp + "cross_attn.q_norm.weight"], self.n_head).view(S, self.n_head, 1, self.hd)
                c_out = []
                for s_idx in range(S):
                    ck, cv = cross[s_idx][i]
                    ca = F.softmax((cq[s_idx] @ ck.transpose(-2, -1)) * scale, dim=-1) @ cv
                    c_out.append(ca.view(1, self.C))
                xs = xs + F.linear(torch.cat(c_out, dim=0), self.w[bp + "cross_attn.proj.weight"])

                h = F.relu(F.linear(_rms(xs), self.w[bp + "fc.weight"]))
                xs = xs + F.linear(h * h, self.w[bp + "fc_out.weight"])

            if t < given - 1:
                continue
            logits = F.linear(_rms(xs), self.w["head.weight"]).float()
            logits = 15.0 * torch.tanh(logits / 15.0)
            logp = F.log_softmax(logits, dim=-1)
            mixed = logp[0] if S == 1 else logp[1] + pushed * (logp[0] - logp[1])
            if temperature > 0:
                probs = F.softmax(mixed / temperature, dim=-1).tolist()
                u = rng()
                nxt = len(probs) - 1
                cum = 0.0
                for idx_p, val_p in enumerate(probs):
                    cum += val_p
                    if cum > u:
                        nxt = idx_p
                        break
            else:
                nxt = int(torch.argmax(mixed).item())
            seq.append(nxt)
            out_tokens.append(nxt)
            if nxt == self.END:
                break
        return out_tokens

    def decode(self, tokens: list[int]) -> list[float]:
        pts: list[float] = []
        x = y = 0.0
        down = False
        for t in tokens:
            if t == DOWN:
                down = True
                pts.extend([x, y, 1.0])
            elif t == UP:
                if down:
                    pts.extend([x, y, 0.0])
                down = False
            elif t < len(self.paths) and self.paths[t]:
                if down:
                    for dx, dy in self.paths[t]:
                        pts.extend([x + dx, y + dy, 1.0])
                dx, dy = self.deltas[t]
                x += dx
                y += dy
        out = [u if i % 3 == 2 else u * self.grid for i, u in enumerate(pts)]
        raw = list(out)
        spans: list[tuple[int, int]] = []
        a = -1
        total_pts = len(raw) // 3
        for i in range(total_pts + 1):
            is_down = i < total_pts and raw[3 * i + 2] == 1.0
            if is_down and a < 0:
                a = i
            if not is_down and a >= 0:
                spans.append((a, i))
                a = -1
        for sa, sb in spans:
            for i in range(sa + 1, sb - 1):
                if sb - sa >= 3:
                    out[3 * i] = (raw[3 * i - 3] + raw[3 * i] + raw[3 * i + 3]) / 3.0
                    out[3 * i + 1] = (raw[3 * i - 2] + raw[3 * i + 1] + raw[3 * i + 4]) / 3.0
            smooth = _curve([[out[3 * (sa + k)], out[3 * (sa + k) + 1]] for k in range(sb - sa)], self.grid)
            for k, (cx, cy) in enumerate(smooth):
                out[3 * (sa + k)] = cx
                out[3 * (sa + k) + 1] = cy
        return out

    def write(self, text: str) -> list[list[float]]:
        words_text = text.split()
        out_words: list[list[float]] = []
        prior: list[str] = []
        prior_tokens: list[list[int]] = []
        for word in words_text:
            if len(" ".join([*prior, word]).encode("utf-8")) > self.max_text_length:
                prior, prior_tokens = [], []
            raw_toks = self.raw(" ".join([*prior, word]), "", prior_tokens, 0.0, 0, None)
            done = bool(raw_toks and raw_toks[-1] == self.END)
            groups: list[list[int]] = [[]]
            for tok in (raw_toks[:-1] if done else raw_toks):
                if tok == self.WORD:
                    groups.append([])
                else:
                    groups[-1].append(tok)
            groups = [g for g in groups if g]
            toks = groups[len(prior) :] if done else (groups[len(prior) : -1] if len(groups) > len(prior) else [])
            if not toks:
                retry = self.raw(word, "", [], 0.0, 0, None)
                done_r = bool(retry and retry[-1] == self.END)
                g2: list[list[int]] = [[]]
                for tok in (retry[:-1] if done_r else retry):
                    if tok == self.WORD:
                        g2.append([])
                    else:
                        g2[-1].append(tok)
                toks = [g for g in g2 if g][:1]
            decoded = self.decode(toks[0] if toks else [])
            out_words.append(decoded)
            prior = [word] if toks else []
            prior_tokens = [toks[0]] if toks else []
        return out_words

    def draw(self, prompt: str) -> list[list[float]]:
        raw_toks = self.raw(prompt, "", [], 0.6, 0, 2.0)
        return [self.decode([t for t in raw_toks if t < self.PAD])]


def _normalize(words: list[list[float]], text: str, sketch: bool) -> dict[str, object]:
    paths: list[list[list[float]]] = []
    line_breaks: set[int] = set()
    if not sketch:
        count = 0
        for line in text.splitlines():
            n = len(line.split())
            if n > 0:
                if count > 0:
                    line_breaks.add(count)
                count += n
    x = y = 0.0
    for idx, word in enumerate(words):
        if idx in line_breaks:
            x = 0.0
            y += 0.34
        lo, hi = math.inf, -math.inf
        for i in range(0, len(word), 3):
            lo = min(lo, word[i])
            hi = max(hi, word[i])
        cur: list[list[float]] = []
        for i in range(0, len(word), 3):
            if word[i + 2] == 1.0:
                cur.append([word[i] - lo + x, word[i + 1] + y])
            elif cur:
                paths.append(cur)
                cur = []
        if cur:
            paths.append(cur)
        if math.isfinite(hi - lo):
            x += (hi - lo) + 0.125
    flat = [pt for p in paths for pt in p]
    if not flat:
        raise RuntimeError("PenGPT GPU returned empty ink.")
    min_x = min(p[0] for p in flat)
    max_x = max(p[0] for p in flat)
    raw_min_y = min(p[1] for p in flat)
    raw_max_y = max(p[1] for p in flat)
    min_y = raw_min_y if sketch else min(-0.22, raw_min_y)
    max_y = raw_max_y if sketch else max(0.08 + y, raw_max_y)
    return {
        "paths": [[[px - min_x, py - min_y] for px, py in path] for path in paths],
        "width": (max_x - min_x) or 1.0,
        "height": (max_y - min_y) or 1.0,
    }


def main() -> int:
    npz_path = Path(os.environ.get("PENGPT_NPZ_PATH", "public/pengpt/pengpt.npz")).resolve()
    info = check_cuda()
    if not info.get("cuda"):
        sys.stderr.write(json.dumps({"event": "error", "error": "CUDA GPU is not available in PyTorch."}) + "\n")
        return 2
    device = torch.device("cuda")
    dtype = torch.float16 if torch.cuda.is_available() else torch.float32
    words = CudaWords(_load_section(npz_path, "words"), device, dtype)
    hand = CudaPen(_load_section(npz_path, "hand"), device, dtype)
    sketch = CudaPen(_load_section(npz_path, "sketch"), device, dtype, encoder=words)
    print(json.dumps({"event": "ready", "device": info["device"], "npz": str(npz_path)}), flush=True)

    for raw_line in sys.stdin:
        raw_line = raw_line.strip()
        if not raw_line:
            continue
        req = json.loads(raw_line)
        req_id = req.get("id")
        try:
            op = req.get("op")
            if op == "ping":
                print(json.dumps({"id": req_id, "ok": True, "device": info["device"]}), flush=True)
            elif op == "generate":
                text = str(req["text"])
                is_sketch = bool(req.get("sketch", False))
                batches = sketch.draw(text) if is_sketch else hand.write(text)
                ink = _normalize(batches, text, is_sketch)
                print(json.dumps({"id": req_id, "ink": ink}), flush=True)
            else:
                print(json.dumps({"id": req_id, "error": f"Unknown op: {op}"}), flush=True)
        except Exception as exc:
            print(json.dumps({"id": req_id, "error": str(exc)}), flush=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
