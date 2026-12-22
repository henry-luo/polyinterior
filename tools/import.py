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
    record = {k: m[k] for k in ("id", "title", "category", "names", "animated", "lo", "hi") if k in m}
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
