"""
Builds PokéBinder's complete pre-computed visual recognition database across ALL ~22,131
Pokémon TCG cards on TCGdex (1999 Base Set -> latest expansions).

Per-card binary record: 48 bytes
  - Bytes 0..7   (uint64 big-endian / 8 uint8): 64-bit 2D DCT pHash of Artwork region (x:9..91%, y:11..55%)
  - Bytes 8..15  (uint64 big-endian / 8 uint8): 64-bit 2D DCT pHash of Full interior card (x:7..93%, y:7..93%)
  - Bytes 16..47 (32 x int8): L2-normalized 32-D Spatial Opponent-Color Embedding
      * 12 dims: 4x3 Artwork grid of glare-clipped Z-scored Luma
      * 12 dims: 4x3 Artwork grid of Z-scored (R - G) opponent chroma
      *  8 dims: 4x2 Full-card grid of Z-scored (B - 0.5*(R+G)) opponent chroma

Outputs:
  - public/card-visual-db.bin    (~1.05 MB raw, ~600 KB gzipped)
  - public/card-visual-meta.json (compact metadata array aligned 1:1 with binary records)
"""

import io
import json
import math
import os
import sys
import time
from concurrent.futures import ThreadPoolExecutor, as_completed

import numpy as np
import requests
from PIL import Image
from requests.adapters import HTTPAdapter

CANON_W = 64
CANON_H = 88
RECORD_BYTES = 48

# Precompute orthonormal 16x16 DCT-II matrix (exact same formula used in TypeScript!)
def make_dct16_matrix() -> np.ndarray:
    N = 16
    mat = np.zeros((N, N), dtype=np.float64)
    for k in range(N):
        alpha = math.sqrt(1.0 / N) if k == 0 else math.sqrt(2.0 / N)
        for n in range(N):
            mat[k, n] = alpha * math.cos((math.pi * (2 * n + 1) * k) / (2.0 * N))
    return mat

DCT16 = make_dct16_matrix()


def box_pool(channel: np.ndarray, x0: float, y0: float, x1: float, y1: float, gw: int, gh: int) -> np.ndarray:
    """Exact area-averaged grid pooling over normalized coordinates [0..1] on a (H, W) array."""
    H, W = channel.shape
    px0 = x0 * W
    px1 = x1 * W
    py0 = y0 * H
    py1 = y1 * H
    out = np.zeros((gh, gw), dtype=np.float64)
    step_x = (px1 - px0) / gw
    step_y = (py1 - py0) / gh
    for gy in range(gh):
        sy0 = int(round(py0 + gy * step_y))
        sy1 = max(sy0 + 1, int(round(py0 + (gy + 1) * step_y)))
        sy0 = max(0, min(H - 1, sy0))
        sy1 = max(sy0 + 1, min(H, sy1))
        for gx in range(gw):
            sx0 = int(round(px0 + gx * step_x))
            sx1 = max(sx0 + 1, int(round(px0 + (gx + 1) * step_x)))
            sx0 = max(0, min(W - 1, sx0))
            sx1 = max(sx0 + 1, min(W, sx1))
            out[gy, gx] = float(channel[sy0:sy1, sx0:sx1].mean())
    return out


def robust_zscore(arr: np.ndarray) -> np.ndarray:
    """Clips glare/deep-shadow outliers (5th..95th pct) and normalizes to zero-mean, unit-std."""
    lo = np.percentile(arr, 5)
    hi = np.percentile(arr, 95)
    if hi <= lo:
        hi = lo + 1.0
    clipped = np.clip(arr, lo, hi)
    mean = float(clipped.mean())
    std = float(clipped.std())
    if std < 1e-4:
        return np.zeros_like(clipped, dtype=np.float64)
    return (clipped - mean) / std


def dct_phash64(grid16: np.ndarray) -> bytes:
    """Computes 64-bit 2D DCT pHash from a 16x16 luminance grid -> 8 bytes."""
    dct2d = DCT16 @ grid16 @ DCT16.T
    block = dct2d[:8, :8].flatten().copy()
    # Exclude DC term [0,0] from median calculation so brightness offset never flips bits
    ac = block[1:]
    med = float(np.median(ac))
    bits = np.zeros(64, dtype=np.uint8)
    bits[0] = 1 if ac.mean() >= 0 else 0
    for i in range(1, 64):
        bits[i] = 1 if block[i] > med else 0
    # Pack 64 bits into 8 bytes (MSB first per byte)
    packed = bytearray(8)
    for b in range(8):
        val = 0
        for k in range(8):
            val = (val << 1) | int(bits[b * 8 + k])
        packed[b] = val
    return bytes(packed)


def compute_descriptor_from_rgb64x88(rgb: np.ndarray) -> bytes:
    """
    Input: rgb uint8/float array of shape (88, 64, 3).
    Output: 48-byte descriptor (bit-identical math to browser TypeScript implementation).
    """
    r = rgb[:, :, 0].astype(np.float64)
    g = rgb[:, :, 1].astype(np.float64)
    b = rgb[:, :, 2].astype(np.float64)

    # Normalize illumination exclusively on interior card area [7%..93%]
    ix0, ix1 = int(round(0.07 * CANON_W)), int(round(0.93 * CANON_W))
    iy0, iy1 = int(round(0.07 * CANON_H)), int(round(0.93 * CANON_H))

    def norm_channel(ch: np.ndarray) -> np.ndarray:
        interior = ch[iy0:iy1, ix0:ix1]
        lo = np.percentile(interior, 5)
        hi = np.percentile(interior, 95)
        if hi <= lo:
            hi = lo + 1.0
        clipped_int = np.clip(interior, lo, hi)
        mean = float(clipped_int.mean())
        std = float(clipped_int.std())
        if std < 1e-4:
            return np.zeros_like(ch, dtype=np.float64)
        return (np.clip(ch, lo, hi) - mean) / std

    rn = norm_channel(r)
    gn = norm_channel(g)
    bn = norm_channel(b)

    luma = 0.299 * rn + 0.587 * gn + 0.114 * bn
    rg_opp = rn - gn
    by_opp = bn - 0.5 * (rn + gn)

    # 1) 64-bit Artwork DCT pHash (x: 0.09..0.91, y: 0.11..0.55)
    art16 = box_pool(luma, 0.09, 0.11, 0.91, 0.55, 16, 16)
    art_hash = dct_phash64(art16)

    # 2) 64-bit Full-interior DCT pHash (x: 0.07..0.93, y: 0.07..0.93)
    full16 = box_pool(luma, 0.07, 0.07, 0.93, 0.93, 16, 16)
    full_hash = dct_phash64(full16)

    # 3) 32-D Spatial Opponent-Color Embedding -> L2-normalized int8[32]
    v_luma = box_pool(luma, 0.10, 0.11, 0.90, 0.55, 4, 3).flatten()     # 12 dims
    v_rg = box_pool(rg_opp, 0.10, 0.11, 0.90, 0.55, 4, 3).flatten()     # 12 dims
    v_by = box_pool(by_opp, 0.08, 0.08, 0.92, 0.92, 4, 2).flatten()     #  8 dims

    vec = np.concatenate([v_luma, v_rg * 0.9, v_by * 0.85])
    norm = float(np.linalg.norm(vec))
    if norm > 1e-6:
        vec = vec / norm
    else:
        vec = np.zeros(32, dtype=np.float64)

    q = np.clip(np.round(vec * 127.0), -127, 127).astype(np.int8)
    return art_hash + full_hash + q.tobytes()


def main():
    out_dir = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', 'public'))
    os.makedirs(out_dir, exist_ok=True)
    bin_path = os.path.join(out_dir, 'card-visual-db.bin')
    meta_path = os.path.join(out_dir, 'card-visual-meta.json')

    session = requests.Session()
    adapter = HTTPAdapter(pool_connections=100, pool_maxsize=100, max_retries=2)
    session.mount('https://', adapter)
    session.mount('http://', adapter)

    print('[1/4] Fetching TCGdex card & set catalogs (EN + IT)...', flush=True)
    en_cards = session.get('https://api.tcgdex.net/v2/en/cards', timeout=25).json()
    it_cards = session.get('https://api.tcgdex.net/v2/it/cards', timeout=25).json()
    en_sets = session.get('https://api.tcgdex.net/v2/en/sets', timeout=20).json()
    it_sets = session.get('https://api.tcgdex.net/v2/it/sets', timeout=20).json()

    it_name_map = {}
    it_img_map = {}
    for c in it_cards:
        if isinstance(c, dict) and c.get('id'):
            it_name_map[c['id']] = c.get('name', '')
            if c.get('image'):
                it_img_map[c['id']] = c['image'].replace('https://assets.tcgdex.net/', '')
    set_name_map = {}
    for s in en_sets:
        if isinstance(s, dict) and s.get('id'):
            set_name_map[s['id']] = s.get('name', '')
    for s in it_sets:
        if isinstance(s, dict) and s.get('id') and s.get('name'):
            set_name_map[s['id']] = s['name']

    valid_cards = [c for c in en_cards if isinstance(c, dict) and c.get('id') and c.get('image')]
    print(f'[2/4] Indexing {len(valid_cards)} cards with official artwork...', flush=True)

    t0 = time.time()
    results = [None] * len(valid_cards)

    def worker_fn(idx_card):
        idx, c = idx_card
        img_base = c['image']
        url = f'{img_base}/low.webp'
        try:
            r = session.get(url, timeout=12)
            if r.status_code != 200:
                return idx, None
            im = Image.open(io.BytesIO(r.content)).convert('RGB')
            im_small = im.resize((CANON_W, CANON_H), Image.Resampling.BILINEAR)
            rgb = np.asarray(im_small, dtype=np.uint8)
            desc = compute_descriptor_from_rgb64x88(rgb)

            cid = c['id']
            set_id = cid.rsplit('-', 1)[0] if '-' in cid else ''
            display_name = it_name_map.get(cid) or c.get('name') or cid
            set_name = set_name_map.get(set_id) or set_id
            local_id = str(c.get('localId') or '')
            # Prefer Italian card scan URL for display when available on TCGdex!
            short_en_img = img_base.replace('https://assets.tcgdex.net/', '')
            short_it_img = it_img_map.get(cid, '')
            display_img = short_it_img or short_en_img
            return idx, (desc, [cid, display_name, set_name, local_id, display_img, short_en_img if short_it_img else ''])
        except Exception:
            return idx, None

    done = 0
    ok = 0
    with ThreadPoolExecutor(max_workers=80) as ex:
        futures = [ex.submit(worker_fn, (i, c)) for i, c in enumerate(valid_cards)]
        for fut in as_completed(futures):
            idx, val = fut.result()
            results[idx] = val
            done += 1
            if val is not None:
                ok += 1
            if done % 2500 == 0 or done == len(valid_cards):
                dt = time.time() - t0
                print(f'  Progress: {done}/{len(valid_cards)} ({ok} indexed, {done/max(dt,0.1):.0f} cards/s)', flush=True)

    print('[3/4] Writing compact binary visual database & metadata...', flush=True)
    bin_buf = bytearray()
    meta_list = []
    for item in results:
        if item is None:
            continue
        desc, meta = item
        bin_buf.extend(desc)
        meta_list.append(meta)

    with open(bin_path, 'wb') as f:
        f.write(bin_buf)

    with open(meta_path, 'w', encoding='utf-8') as f:
        json.dump(meta_list, f, ensure_ascii=False, separators=(',', ':'))

    print(
        f'[4/4] DONE! Indexed {len(meta_list)} cards in {time.time()-t0:.1f}s -> '
        f'bin={len(bin_buf)/1024:.1f} KB, meta={os.path.getsize(meta_path)/1024:.1f} KB',
        flush=True,
    )


if __name__ == '__main__':
    main()
