"""Render the fully covered portion of a QGIS-prepared Taishan DEM."""
import base64
import json
import math
import sys
from pathlib import Path
from urllib.parse import urlencode
from urllib.request import Request, urlopen

import numpy as np
from osgeo import gdal


def covered_window(valid):
    north, south = 0, valid.shape[0]
    west, east = 0, valid.shape[1]
    while not valid[north:south, west:east].all():
        edges = [
            (~valid[north, west:east]).mean(), (~valid[south - 1, west:east]).mean(),
            (~valid[north:south, west]).mean(), (~valid[north:south, east - 1]).mean(),
        ]
        edge = int(np.argmax(edges))
        if edges[edge] == 0 or min(south - north, east - west) < 3:
            raise ValueError("The prepared DEM has interior missing data")
        if edge == 0:
            north += 1
        elif edge == 1:
            south -= 1
        elif edge == 2:
            west += 1
        else:
            east -= 1
    return north, south, west, east


def main(folder, gray=False):
    gdal.UseExceptions()
    dem = gdal.Open(str(folder / "terrain-meters.tif"))
    grid = dem.ReadAsArray()
    nodata = dem.GetRasterBand(1).GetNoDataValue()
    north, south, west, east = covered_window(np.isfinite(grid) & (grid != nodata))
    grid = grid[north:south, west:east]
    height, width = grid.shape
    origin_x, pixel_x, _, origin_y, _, pixel_y = dem.GetGeoTransform()
    xmin, ymax = gdal.ApplyGeoTransform(dem.GetGeoTransform(), west + 0.5, north + 0.5)
    xmax, ymin = gdal.ApplyGeoTransform(dem.GetGeoTransform(), east - 0.5, south - 0.5)
    assert 2 <= height <= 256 and 2 <= width <= 256
    assert pixel_x > 0 and pixel_y < 0
    scale = 16 / max(xmax - xmin, ymax - ymin)

    image = None
    image_width = image_height = 0
    if not gray:
        crs = dem.GetSpatialRef().GetAuthorityCode(None)
        image_scale = 2048 / max(xmax - xmin, ymax - ymin)
        image_width, image_height = round((xmax - xmin) * image_scale), round((ymax - ymin) * image_scale)
        # Match the service image aspect exactly to retain the requested extent.
        image_height = 2048 if ymax - ymin >= xmax - xmin else image_height
        params = urlencode({
            "bbox": f"{xmin},{ymin},{xmax},{ymax}", "bboxSR": crs, "imageSR": crs,
            "size": f"{image_width},{image_height}", "format": "jpg", "f": "image",
        })
        endpoint = "https://server.arcgisonline.com/arcgis/rest/services/World_Imagery/MapServer/export"
        with urlopen(f"{endpoint}?{params}", timeout=45) as response:
            image = response.read(2_000_000)
        if not image.startswith(b"\xff\xd8") or not image.endswith(b"\xff\xd9"):
            raise ValueError("Esri did not return a complete JPEG")
        (folder / "surface-esri.jpg").write_bytes(image)

    job = {
        "elevations": grid.astype(float).round(2).tolist(),
        "dimensions": {
            "width": (xmax - xmin) * scale, "depth": (ymax - ymin) * scale,
            "elevationScale": scale * 1.5, "baseElevation": float(grid.min()),
        },
        "view": [0.50, -0.62, 0.60],
        "lighting": {"azimuth": 315, "altitude": 42, "energy": 2.5, "ambient": 0.52, "softness": 4},
        "layers": [
            {"name": "Surface cover", "color": "#ad8d66"},
            {"name": "Granite", "color": "#a98472"},
            {"name": "Diorite", "color": "#777c7b"},
            {"name": "Gneiss", "color": "#625d6b"},
        ],
        "geologyEvidence": "regional",
        "rockTexturesEnabled": True,
        "demGrayMode": gray,
        "surface": "data:image/jpeg;base64," + base64.b64encode(image).decode("ascii") if image else None,
        "attribution": (f"ASTER GDEM V2, QGIS / UTM 50N, {width}x{height}, ~{pixel_x:.1f} m grid; "
                        "vertical scale 1.5x" + (f"; Esri World Imagery {image_width}x{image_height}" if image else "")),
    }
    origin = "http://127.0.0.1:3012"
    request = Request(f"{origin}/api/blender-render", data=json.dumps(job, separators=(",", ":")).encode(),
                      headers={"Content-Type": "application/json", "Origin": origin})
    with urlopen(request, timeout=245) as response:
        png = response.read()
    if not png.startswith(b"\x89PNG\r\n\x1a\n"):
        raise ValueError("Blender did not return a PNG")
    filename = "Taishan-QGIS-Gray.png" if gray else "Taishan-QGIS-Blender.png"
    (folder / filename).write_bytes(png)
    print(json.dumps({"grid": [width, height], "image": [image_width, image_height],
                      "bbox": [xmin, ymin, xmax, ymax], "pngBytes": len(png)}))


if __name__ == "__main__":
    main(Path(sys.argv[1]), gray="--gray" in sys.argv[2:])
