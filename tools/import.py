"""Rebuild the public pack from a local Homer checkout. Requires cwebp."""
import concurrent.futures
import hashlib
import json
from pathlib import Path
import re
import struct
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[1]
SOURCE = Path(sys.argv[1]).resolve()
PACK = SOURCE / "asset/models/homer-interior"
PREVIEWS = SOURCE / "interior/previews"
COUNT = 1001
models = json.loads((SOURCE / "interior/models.json").read_text())[:COUNT]
if len({m["id"] for m in models}) != COUNT:
    sys.exit(f"Expected {COUNT:,} unique models")
for folder in ("models", "previews", "shadows"):
    (ROOT / folder).mkdir(exist_ok=True)

checksums = {}
textures = set()
catalog = []


def save(name, data):
    checksums[name] = hashlib.sha256(data).hexdigest()
    (ROOT / name).write_bytes(data)


def preview(model):
    key = model["id"]
    # Tile three in row one is the full-detail, three-quarter studio render.
    subprocess.run(["cwebp", "-quiet", "-crop", "1920", "0", "960", "960",
                    "-resize", "400", "400", "-q", "88", PREVIEWS / f"{key}.webp",
                    "-o", ROOT / f"previews/{key}.webp"], check=True)


for m in models:
    key = m["id"]
    if not re.fullmatch(r"[a-z0-9-]+", key):
        sys.exit(f"Invalid model ID {key}")
    if m["body"] != m["finishes"][0] or len(set(m["finishes"])) != 3:
        sys.exit(f"Unexpected finishes for {key}")
    record = {k: m[k] for k in ("id", "title", "category", "names", "finishes", "animated", "lo", "hi") if k in m}
    record["levels"] = []
    for i in range(3):
        level = m["levels"][i]
        name = f"{key}.lod{i}.glb"
        data = (PACK / name).read_bytes()
        if hashlib.sha256(data).hexdigest() != level["sha256"]:
            sys.exit(f"Inventory mismatch for {name}")
        size, = struct.unpack_from("<I", data, 12)
        doc = json.loads(data[20:20+size])
        for image in doc.get("images", []):
            if not re.fullmatch(r"[a-zA-Z0-9_-]+\.png", image["uri"]):
                sys.exit(f"Unexpected image reference in {name}")
            textures.add(image["uri"])
        save("models/" + name, data)
        record["levels"].append({"triangles": level["triangle_count"], "bytes": len(data)})
    save(f"shadows/{key}.png", (PREVIEWS / "contact" / f"{key}-floor.png").read_bytes())
    catalog.append(record)

# The first finish is baked into each GLB. The viewer applies the other two to the
# material named after the first, so publish their settings and maps too.
source_menu = json.loads((SOURCE / "interior/finishes.json").read_text())
menu = {k: {f: source_menu[k][f] for f in ("title", "color", "swatch", "metalness", "roughness", "surface", "transmission")
            if f in source_menu[k]}
        for k in sorted({k for m in catalog for k in m["finishes"]})}
textures |= {f"{f['surface']}-{t}.png" for f in menu.values() for t in ("colour", "orm", "normal")}
save("finishes.json", (json.dumps(menu, indent=1, ensure_ascii=False) + "\n").encode())
# Lamps: the viewer's light switch makes these materials glow and adds a light per lens.
source_lamps = json.loads((SOURCE / "interior/lighting.json").read_text())
lamps = [(m["id"], source_lamps[m["id"]]) for m in catalog if m["id"] in source_lamps]
save("lighting.json", ("{\n" + ",\n".join(json.dumps(k) + ": " + json.dumps(v, separators=(",", ":")) for k, v in lamps) + "\n}\n").encode())
for name in sorted(textures):
    save("models/" + name, (PACK / name).read_bytes())
save("catalog.json", ("[\n" + ",\n".join(json.dumps(m, ensure_ascii=False) for m in catalog) + "\n]\n").encode())
with concurrent.futures.ThreadPoolExecutor(max_workers=4) as workers:
    list(workers.map(preview, catalog))
for m in catalog:
    name = f"previews/{m['id']}.webp"
    checksums[name] = hashlib.sha256((ROOT / name).read_bytes()).hexdigest()
(ROOT / "SHA256SUMS").write_text("".join(f"{v}  {k}\n" for k, v in sorted(checksums.items())))
print(f"{len(models)} models, {len(textures)} shared textures, {len(checksums)} files")
