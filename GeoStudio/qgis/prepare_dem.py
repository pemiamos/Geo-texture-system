"""Inspect and prepare a DEM with the QGIS Python/GDAL environment."""
import argparse
import json
from pathlib import Path

import numpy as np
from osgeo import gdal
from qgis.core import Qgis, QgsApplication, QgsProject, QgsRasterLayer, QgsReferencedRectangle


def describe(path):
    dataset = gdal.Open(str(path))
    band = dataset.GetRasterBand(1)
    spatial_ref = dataset.GetSpatialRef()
    return {
        "name": path.name,
        "size": [dataset.RasterXSize, dataset.RasterYSize],
        "transform": dataset.GetGeoTransform(can_return_null=True),
        "crs": spatial_ref.GetAuthorityCode(None) if spatial_ref else None,
        "type": gdal.GetDataTypeName(band.DataType),
        "minmax": band.ComputeRasterMinMax(False),
        "nodata": band.GetNoDataValue(),
        "scale": band.GetScale(),
        "offset": band.GetOffset(),
        "unit": band.GetUnitType(),
    }


def prepare(source, output, target_crs, reference=None):
    output.mkdir(parents=True, exist_ok=True)
    dem_path = output / "terrain-meters.tif"
    # Preserve floating-point elevations. Quantization is only for the separate height image.
    dem = gdal.Warp(str(dem_path), str(source), dstSRS=target_crs, outputType=gdal.GDT_Float32,
                    resampleAlg=gdal.GRA_Bilinear, dstNodata=-9999, creationOptions=["COMPRESS=DEFLATE"])
    if dem is None:
        raise RuntimeError("Reprojection failed")
    heights = dem.ReadAsArray()
    valid = np.isfinite(heights) & (heights != -9999)
    low = float(heights[valid].min())
    high = float(heights[valid].max())
    if high <= low or high - low > 10_000:
        raise ValueError("Source must be an unencoded elevation raster in metres")
    heightmap = np.zeros(heights.shape, dtype=np.uint16)
    heightmap[valid] = 1 + np.rint((heights[valid] - low) * (65534 / (high - low))).astype(np.uint16)
    encoded = gdal.GetDriverByName("MEM").Create("", dem.RasterXSize, dem.RasterYSize, 1, gdal.GDT_UInt16)
    encoded.GetRasterBand(1).WriteArray(heightmap)
    encoded.GetRasterBand(1).SetNoDataValue(0)
    gdal.GetDriverByName("PNG").CreateCopy(str(output / "height-16bit.png"), encoded)
    dem.FlushCache()
    metadata = describe(dem_path)
    metadata.update({"source": source.name, "minMeters": low, "maxMeters": high,
                     "missingPixels": int(valid.size - valid.sum()), "validGrayRange": [1, 65535]})
    (output / "height-16bit.json").write_text(json.dumps(metadata, indent=2, ensure_ascii=False), encoding="utf-8")

    project = QgsProject.instance()
    layer = QgsRasterLayer(str(dem_path), "DEM · metres")
    if not layer.isValid():
        raise RuntimeError("QGIS could not load the prepared DEM")
    project.addMapLayer(layer)
    project.setCrs(layer.crs())
    if reference:
        reference_layer = QgsRasterLayer(str(reference.resolve()), "Processed reference · encoded height")
        if not reference_layer.isValid():
            raise RuntimeError("QGIS could not load the processed reference")
        project.addMapLayer(reference_layer)
        project.layerTreeRoot().findLayer(reference_layer.id()).setItemVisibilityChecked(False)
    project.viewSettings().setDefaultViewExtent(QgsReferencedRectangle(layer.extent(), layer.crs()))
    project.setFileName(str(output / "Taishan-prepared.qgz"))
    if not project.write():
        raise RuntimeError("QGIS project could not be saved")
    print(json.dumps(metadata, ensure_ascii=True))


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("inputs", type=Path, nargs="+")
    parser.add_argument("--output", type=Path)
    parser.add_argument("--crs", default="EPSG:32650")
    parser.add_argument("--reference", type=Path)
    args = parser.parse_args()
    gdal.UseExceptions()
    gdal.SetConfigOption("GDAL_PAM_ENABLED", "NO")
    print(Qgis.QGIS_VERSION)
    if args.output:
        if len(args.inputs) != 1:
            parser.error("--output requires one elevation raster")
        app = QgsApplication([], False)
        app.initQgis()
        prepare(args.inputs[0], args.output.resolve(), args.crs, args.reference)
        QgsProject.instance().clear()
        app.exitQgis()
    else:
        for path in args.inputs:
            print(json.dumps(describe(path), ensure_ascii=True))


if __name__ == "__main__":
    main()
