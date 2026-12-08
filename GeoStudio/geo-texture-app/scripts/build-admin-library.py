"""Pack the CTAmap 2026 GeoPackages for GeoStudio using GDAL and Python."""

import argparse
import gzip
import json
import sqlite3
import subprocess
from collections import defaultdict
from pathlib import Path


def table_name(tier):
    return f"T2026_{tier}"


def normalized_features(ogr2ogr, folder, tier, simplify=None):
    source = folder / f"{table_name(tier)}.gpkg"
    command = [str(ogr2ogr), "-f", "GeoJSONSeq", "-dim", "XY", "-lco", "COORDINATE_PRECISION=6"]
    if simplify is not None:
        command += ["-simplify", str(simplify)]
    command += ["/vsistdout/", str(source), table_name(tier)]
    with subprocess.Popen(command, stdout=subprocess.PIPE, encoding="utf-8") as process:
        for line in process.stdout:
            if line.strip():
                yield json.loads(line.lstrip("\x1e"))
        if process.wait() != 0:
            raise RuntimeError(f"GDAL could not read {source}")


def codes(folder, tier):
    table = table_name(tier)
    field = "FIRST_GID" if tier == "province" else "code"
    with sqlite3.connect((folder / f"{table}.gpkg").as_uri() + "?mode=ro", uri=True) as connection:
        return {code for code, in connection.execute(f'SELECT "{field}" FROM "{table}"')
                if code and code.isascii() and code.isdecimal() and len(code) == 6}


def label(properties, *fields):
    return " ".join(dict.fromkeys(str(properties[key]).strip() for key in fields if properties.get(key)))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("folder", type=Path, help="Folder containing the three T2026 GeoPackage downloads")
    parser.add_argument("--ogr2ogr", default="ogr2ogr", help="GDAL's ogr2ogr executable path")
    args = parser.parse_args()
    root = args.folder.resolve()
    public = Path(__file__).resolve().parents[1] / "public"
    destination = public / "admin-library"
    destination.mkdir(exist_ok=True)
    province_codes = codes(root, "province")
    county_codes = codes(root, "county") - province_codes
    prefecture_codes = codes(root, "prefecture") - province_codes - county_codes
    index = []
    groups = defaultdict(list)

    def add(feature, code, name, aliases, level, country_chunk, parent, source="cta"):
        if not feature.get("geometry") or not name or country_chunk not in province_codes:
            raise ValueError(f"Incomplete boundary record for {code}")
        index.append({"id": code, "code": feature.get("code", code), "name": name, "aliases": aliases,
                      "level": level, "chunk": country_chunk, "parent": parent})
        groups[country_chunk].append({"type": "Feature", "id": code, "geometry": feature["geometry"],
                                       "properties": {"name": name, "aliases": aliases, "adcode": feature.get("code", code),
                                                      "parentcode": parent, "level": level, "source": source}})

    for feature in normalized_features(args.ogr2ogr, root, "province"):
        p = feature["properties"]
        code = p["FIRST_GID"]
        add(feature, code, p["省"], label(p, "ENG_NAME", "VAR_NAME"), "province", code, "")
    for feature in normalized_features(args.ogr2ogr, root, "prefecture"):
        p = feature["properties"]
        if p["code"] in prefecture_codes:
            province = p["code_1"]
            add(feature, p["code"], p["地名"], label(p, "省级", "曾用名", "ENG_NAME", "VAR_NAME"), "city", province, province)
    for feature in normalized_features(args.ogr2ogr, root, "county"):
        p = feature["properties"]
        if p["code"] in county_codes:
            province = p["code_1"]
            parent = p.get("code_2")
            if parent not in prefecture_codes:
                parent = province
            add(feature, p["code"], p["地名"], label(p, "省级", "地级", "曾用名", "ENG_NAME", "VAR_NAME"), "county", province, parent)

    with (public / "admin-samples" / "kowloon-districts.geojson").open(encoding="utf-8") as stream:
        for feature in json.load(stream)["features"]:
            p = feature["properties"]
            code = f'hk-{p["code"]}'
            add({**feature, "code": p["code"]}, code, p["name"], p["aliases"], "county", "810000", "810000", "hk")

    # The national map draws a lightweight overview. Exports open the full province chunk.
    overview = []
    for feature in normalized_features(args.ogr2ogr, root, "province", simplify=.035):
        p = feature["properties"]
        overview.append({"type": "Feature", "id": p["FIRST_GID"], "geometry": feature["geometry"],
                         "properties": {"name": p["省"], "adcode": p["FIRST_GID"], "level": "province", "source": "cta"}})
    groups["overview"] = overview

    def compact(value):
        return json.dumps(value, separators=(",", ":"), ensure_ascii=False)

    for key, features in groups.items():
        contents = compact({"type": "FeatureCollection", "features": features}).encode("utf-8")
        (destination / f"{key}.geojson.gz").write_bytes(gzip.compress(contents, compresslevel=6, mtime=0))
    tiers = {"province": "省级", "city": "市级", "county": "县区"}
    for entry in index:
        entry["level"] = tiers.get(entry["level"], entry["level"])
    index.sort(key=lambda entry: (entry["level"], entry["id"]))
    (destination / "index.json").write_text(compact(index) + "\n", encoding="utf-8")
    print({level: sum(row["level"] == level for row in index) for level in sorted(set(tiers.values()))})
    print(f"{len(groups)} geometry files, {sum(path.stat().st_size for path in destination.glob('*.gz')):,} bytes")


if __name__ == "__main__":
    main()
