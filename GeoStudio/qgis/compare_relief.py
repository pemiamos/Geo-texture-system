"""Compare sampling and relief shading on one fixed QGIS-prepared terrain window."""
import sys
from pathlib import Path

import numpy as np
from osgeo import gdal
from PIL import Image, ImageDraw, ImageFont

from render_prepared import covered_window


def hillshade(grid, spacing_x, spacing_y, exaggeration, azimuth=315, altitude=40):
    dy, dx = np.gradient(grid * exaggeration, spacing_y, spacing_x)
    azimuth, altitude = np.deg2rad([azimuth, altitude])
    # Rows run southward; a surface normal points against the uphill gradient.
    cosine = (np.sin(altitude) - np.cos(altitude) * (
        dx * np.sin(azimuth) - dy * np.cos(azimuth)
    )) / np.sqrt(1 + dx * dx + dy * dy)
    return np.clip(cosine, 0, 1)


def tone(values):
    return Image.fromarray(np.rint(32 + 214 * np.clip(values, 0, 1)).astype(np.uint8))


def resample(grid, size):
    return np.asarray(Image.fromarray(grid.astype(np.float32)).resize(size, Image.Resampling.BILINEAR))


def main(folder):
    gdal.UseExceptions()
    dem = gdal.Open(str(folder / "terrain-meters.tif"))
    grid = dem.ReadAsArray()
    valid = np.isfinite(grid) & (grid != dem.GetRasterBand(1).GetNoDataValue())
    north, south, west, east = covered_window(valid)
    grid = grid[north:south, west:east]
    rows, cols = grid.shape
    _, dx, _, _, _, neg_dy = dem.GetGeoTransform()
    dy = -neg_dy
    width, depth = (cols - 1) * dx, (rows - 1) * dy
    hidpi = (650, round(650 * depth / width))

    coarse = resample(grid, (34, 34))
    classic = hillshade(grid, dx, dy, 1.5)
    coarse_shade = hillshade(coarse, width / 33, depth / 33, 1.5)
    exaggerated = hillshade(grid, dx, dy, 3)
    broad = resample(grid, (70, 74))
    broad_shade = hillshade(broad, width / 69, depth / 73, 1.25, altitude=45)
    broad_shade = resample(broad_shade, (cols, rows))
    secondary = hillshade(grid, dx, dy, 1.5, azimuth=45, altitude=48)
    detail = np.clip(0.62 * classic + 0.23 * broad_shade + 0.15 * secondary, 0, 1)
    tiles = [
        ("A  34 x 34 / 1.5x", coarse_shade),
        (f"B  {cols} x {rows} / 1.5x", classic),
        (f"C  {cols} x {rows} / 3.0x", exaggerated),
        (f"D  {cols} x {rows} / multiscale", detail),
    ]
    padding = 18
    caption = 37
    panel_w, panel_h = hidpi[0], hidpi[1] + caption
    canvas = Image.new("RGB", (panel_w * 2 + padding * 3, panel_h * 2 + padding * 3 + 48), "#f4f4ef")
    draw = ImageDraw.Draw(canvas)
    font = ImageFont.truetype("C:/Windows/Fonts/segoeui.ttf", 22)
    for i, (title, shade) in enumerate(tiles):
        x = padding + (i % 2) * (panel_w + padding)
        y = padding + (i // 2) * (panel_h + padding)
        draw.text((x, y), title, font=font, fill="#182124")
        tile = tone(shade).resize(hidpi, Image.Resampling.BILINEAR)
        canvas.paste(tile, (x, y + caption))
    draw.text((padding, canvas.height - 43), "Taishan | same extent, north up | ASTER GDEM V2, QGIS / UTM 50N",
              font=font, fill="#182124")
    canvas.save(folder / "Taishan-relief-comparison.png")
    tone(detail).save(folder / "Taishan-multiscale-hillshade.png")
    with Image.open(folder / "surface-esri.jpg") as image:
        satellite = np.asarray(image.convert("RGB"), dtype=np.float32) / 255
        light = resample(detail, image.size)
        # Keep the registered imagery as color and use the DEM for relief modulation.
        gain = np.clip(1.10 + (light - 0.58) * 0.9, 0.66, 1.43)
        composite = np.rint(np.clip(satellite * gain[:, :, None], 0, 1) * 255).astype(np.uint8)
        Image.fromarray(composite).save(folder / "Taishan-Atlas-relief.png")
    print(f"Native {cols} x {rows}, {dx:.1f} x {dy:.1f} m; coarse {width/33:.1f} x {depth/33:.1f} m")


if __name__ == "__main__":
    main(Path(sys.argv[1]))
