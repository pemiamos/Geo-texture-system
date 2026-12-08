"""Build packed Blender materials and repeat-test swatches from rock photographs."""
from pathlib import Path
from math import ceil
import json
import sys

import bpy
import numpy as np
from mathutils import Vector

ROOT = Path(__file__).resolve().parent
SOURCE = ROOT / "lithology-sources"
MAPS = ROOT / "maps"
SIZE = 1024
CATALOG = json.loads((ROOT.parent / "geo-texture-app" / "src" / "config" /
                      "rock-material-library.json").read_text(encoding="utf-8"))

# Crop bounds are normalized in the original image, from its lower-left corner.
# Adjust per photograph to keep backgrounds and specimen edges out of the maps.
ROCKS = {
    "Sandstone": (476, (.25, .39, .71, .86), .76),
    "Arkose": (473, (.22, .30, .66, .78), .82),
    "Limestone": (484, (.25, .34, .74, .69), .82),
    "Travertine": (489, (.30, .23, .70, .66), .86),
    "Shale": (480, (.24, .38, .75, .67), .87),
    "Conglomerate": (466, (.46, .26, .84, .70), .84),
    "Slate": (422, (.24, .37, .75, .68), .79),
    "Schist": (426, (.28, .36, .72, .70), .77),
    "Gneiss": (432, (.17, .36, .58, .70), .79),
    "Granite": (375, (.47, .34, .85, .76), .80),
    "Basalt": (455, (.25, .34, .75, .68), .83),
    "Dolomite": (495, (.24, .23, .81, .68), .82),
    "Chalk": (488, (.34, .29, .78, .78), .93),
    "Siltstone": (238, (.34, .32, .85, .78), .87),
    "Breccia": (467, (.22, .39, .78, .87), .83),
    "Mudstone": (9, (.29, .32, .80, .81), .88),
    "Coal": (501, (.22, .31, .80, .77), .68),
    "Chert": (482, (.41, .55, .83, .84), .70),
    "Gypsum": (500, (.30, .29, .74, .86), .79),
    "Anhydrite": (587, (.31, .30, .68, .75), .80),
    "EvaporiteMix": (604, (.37, .21, .77, .70), .78),
    "RockSalt": ("https://www.usgs.gov/media/images/salt-sodium-chlorine-0", (.08, .05, .94, .96), .54),
    "Gravel": (1787, (.14, .15, .78, .86), .91),
    "Andesite": (91, (.24, .24, .80, .80), .83),
    "Rhyolite": (376, (.25, .44, .76, .86), .82),
    "Tuff": (461, (.39, .25, .73, .69), .88),
    "Obsidian": (413, (.31, .23, .65, .65), .55),
    "Pumice": (415, (.32, .26, .69, .74), .91),
    "Granodiorite": (25, (.36, .32, .76, .84), .82),
    "Diorite": (35, (.31, .29, .76, .78), .82),
    "Gabbro": (452, (.36, .34, .75, .73), .83),
    "Quartzite": (513, (.11, .12, .94, .88), .76),
    "Marble": (508, (.29, .39, .80, .85), .77),
    "Clay": (2356, (.26, .30, .72, .70), .91),
}


def cropped_photo(path, bounds):
    image = bpy.data.images.load(str(path), check_existing=False)
    width, height = image.size
    if not width or not height:
        raise ValueError(f"Cannot decode {path}")
    rgba = np.empty(width * height * 4, dtype=np.float32)
    image.pixels.foreach_get(rgba)
    bpy.data.images.remove(image)
    x0, y0, x1, y1 = bounds
    # Use bilinear sampling and preserve the shape of photographed grains.
    crop_w, crop_h = (x1 - x0) * width, (y1 - y0) * height
    span = min(crop_w, crop_h)
    x = (x0 + x1) * width / 2 + np.linspace(-span / 2, span / 2, SIZE)
    y = (y0 + y1) * height / 2 + np.linspace(-span / 2, span / 2, SIZE)
    left, bottom = x.astype(int), y.astype(int)
    dx, dy = (x - left)[None, :, None], (y - bottom)[:, None, None]
    src = rgba.reshape(height, width, 4)[:, :, :3]
    lower = src[bottom[:, None], left] * (1 - dx) + src[bottom[:, None], left + 1] * dx
    upper = src[bottom[:, None] + 1, left] * (1 - dx) + src[bottom[:, None] + 1, left + 1] * dx
    return (lower * (1 - dy) + upper * dy).astype(np.float32)


def join_axis(image):
    # Offset the boundary to the center and blend the opposing source margins
    # through an irregular overlap. Roll the blend away from the saved edges.
    span = image.shape[0]
    overlap = span // 5
    phase = np.linspace(0, 1, overlap, dtype=np.float32)[:, None]
    across = np.arange(image.shape[1]) / image.shape[1] * (2 * np.pi)
    wave = .22 * np.sin(across * 3) + .09 * np.sin(across * 7)
    alpha = np.clip(phase + 4 * phase * (1 - phase) * wave, 0, 1)
    alpha = (alpha * alpha * (3 - 2 * alpha))[..., None]
    seam = image[-overlap:] * (1 - alpha) + image[:overlap] * alpha
    joined = np.concatenate((seam, image[overlap:-overlap]), axis=0)
    return np.roll(joined, len(joined) // 3, axis=0)


def seamless(photo):
    tile = join_axis(join_axis(photo).swapaxes(0, 1)).swapaxes(0, 1)
    # Wrapped bilinear resize keeps the seamless interval when sampling.
    sample = np.arange(SIZE) * len(tile) / SIZE
    i = sample.astype(int)
    j = (i + 1) % len(tile)
    amount = (sample - i).astype(np.float32)
    columns = tile[:, i] * (1 - amount[None, :, None]) + tile[:, j] * amount[None, :, None]
    return columns[i] * (1 - amount[:, None, None]) + columns[j] * amount[:, None, None]


def derived_maps(color, roughness):
    luminance = color @ np.array([.2126, .7152, .0722], dtype=np.float32)
    fy = np.fft.fftfreq(SIZE)[:, None]
    fx = np.fft.rfftfreq(SIZE)[None, :]
    low_frequency = np.exp(-2 * np.pi**2 * 9**2 * (fx**2 + fy**2))
    local = np.fft.irfft2(np.fft.rfft2(luminance) * low_frequency, s=luminance.shape, axes=(0, 1))
    relief = np.clip(luminance - local, -.15, .15)
    gx = (np.roll(relief, -1, axis=1) - np.roll(relief, 1, axis=1)) * -1.45
    gy = (np.roll(relief, -1, axis=0) - np.roll(relief, 1, axis=0)) * -1.45
    normal = np.stack((gx, gy, np.ones_like(gx)), axis=-1)
    normal /= np.linalg.norm(normal, axis=-1, keepdims=True)
    rough = np.repeat(np.clip(roughness - .25 * relief, .55, .95)[..., None], 3, axis=-1)
    return normal * .5 + .5, rough


def write_map(name, suffix, rgb, colorspace):
    image = bpy.data.images.new(name, SIZE, SIZE, alpha=False)
    # The source photo pixels are already encoded as sRGB. Preserve those
    # numbers on disk, then tag the loaded image for shader sampling.
    image.colorspace_settings.name = "Non-Color"
    rgba = np.ones((SIZE, SIZE, 4), dtype=np.float32)
    rgba[:, :, :3] = np.clip(rgb, 0, 1)
    image.pixels.foreach_set(rgba.ravel())
    file = str(MAPS / name / f"{name}_{suffix}.png")
    image.filepath_raw = file
    image.file_format = "PNG"
    image.save()
    bpy.data.images.remove(image)
    image = bpy.data.images.load(file)
    image.colorspace_settings.name = colorspace
    image.name = f"{name} · {suffix}"
    image.pack()
    return image


def material_maps(name, asset):
    if asset["format"] == "jpg":
        for kind in ("BaseColor", "NormalGL", "Roughness"):
            image = bpy.data.images.load(str(MAPS / name / f"{name}_{kind}.jpg"))
            image.colorspace_settings.name = "sRGB" if kind == "BaseColor" else "Non-Color"
            image.pack()
            yield kind, image
        return
    source_id, bounds, roughness = ROCKS[name]
    assert source_id == asset["source"]
    filename = "sandstone-476.jpg" if name == "Sandstone" else f"{name.lower()}.jpg"
    color = seamless(cropped_photo(SOURCE / filename, bounds))
    normal, rough = derived_maps(color, roughness)
    (MAPS / name).mkdir(parents=True, exist_ok=True)
    for kind, pixels, colorspace in (
        ("BaseColor", color, "sRGB"), ("NormalGL", normal, "Non-Color"), ("Roughness", rough, "Non-Color"),
    ):
        yield kind, write_map(name, kind, pixels, colorspace)


def make_material(name, asset):
    source = asset["source"]
    material = bpy.data.materials.new(name)
    material.use_nodes = True
    material.asset_mark()
    material.asset_data.description = (
        f"GeoDIL {source}; photo-derived seamless rock; estimated relief and roughness."
        if isinstance(source, int) else "Photo material; see source metadata."
    )
    material["source"] = f"https://geodil.dperkins.org/h/{source}.html" if isinstance(source, int) else source
    nodes, links = material.node_tree.nodes, material.node_tree.links
    shader = nodes.get("Principled BSDF")
    shader.location = (100, 160)
    sockets = {"BaseColor": "Base Color", "NormalGL": "Normal", "Roughness": "Roughness"}
    for index, (kind, image) in enumerate(material_maps(name, asset)):
        texture = nodes.new("ShaderNodeTexImage")
        texture.image = image
        texture.extension = "REPEAT"
        texture.location = (-580, 210 - index * 280)
        output = texture.outputs["Color"]
        if kind == "NormalGL":
            normal_node = nodes.new("ShaderNodeNormalMap")
            normal_node.location = (-190, -75)
            normal_node.inputs["Strength"].default_value = .65
            links.new(output, normal_node.inputs["Color"])
            output = normal_node.outputs["Normal"]
        links.new(output, shader.inputs[sockets[kind]])
    return material


def label(text, x, y):
    curve = bpy.data.curves.new(text, "FONT")
    curve.body = text
    curve.size = .17
    curve.align_x = "CENTER"
    obj = bpy.data.objects.new(text, curve)
    bpy.context.collection.objects.link(obj)
    obj.location = (x, y, .01)
    curve.materials.append(ink)


bpy.ops.wm.read_factory_settings(use_empty=True)
args = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
if args and args[0] == "--maps":
    for name in args[1:]:
        for kind, image in material_maps(name, CATALOG[name]):
            print(f"{name}: wrote {kind}")
    sys.exit(0)
scene = bpy.context.scene
ink = bpy.data.materials.new("Ink")
ink.diffuse_color = (.028, .03, .035, 1)
ink.use_nodes = True
ink_shader = ink.node_tree.nodes.get("Principled BSDF")
ink_shader.inputs["Base Color"].default_value = ink.diffuse_color
ink_shader.inputs["Roughness"].default_value = 1
assets = [(name, asset) for name, asset in CATALOG.items() if not asset.get("fallback")]
columns = 6
rows = ceil(len(assets) / columns)
for index, (name, asset) in enumerate(assets):
    material = make_material(name, asset)
    x, y = (index % columns - (columns - 1) / 2) * 2.48, ((rows - 1) / 2 - index // columns) * 2.54
    bpy.ops.mesh.primitive_plane_add(size=2.16, location=(x, y, 0))
    swatch = bpy.context.object
    swatch.name = f"{name} · 2× repeat test"
    swatch.data.materials.append(material)
    for uv in swatch.data.uv_layers.active.data:
        uv.uv *= 2
    label(name, x, y - 1.29)

bpy.ops.mesh.primitive_plane_add(size=32, location=(0, 0, -.06))
paper = bpy.data.materials.new("Swatch background")
paper.diffuse_color = (.42, .43, .44, 1)
paper.use_nodes = True
paper_shader = paper.node_tree.nodes.get("Principled BSDF")
paper_shader.inputs["Base Color"].default_value = paper.diffuse_color
paper_shader.inputs["Roughness"].default_value = 1
bpy.context.object.data.materials.append(paper)
bpy.ops.object.camera_add(location=(0, -.10, 11))
camera = bpy.context.object
camera.rotation_euler = (0, 0, 0)
camera.data.type = "ORTHO"
camera.data.ortho_scale = columns * 2.48 + .35
scene.camera = camera
for pos, power, size in (((-5, 3, 10), 1500, 13), ((6, -4, 10), 600, 11)):
    bpy.ops.object.light_add(type="AREA", location=pos)
    light = bpy.context.object
    light.rotation_euler = (-Vector(pos)).to_track_quat("-Z", "Y").to_euler()
    light.data.energy, light.data.shape, light.data.size = power, "DISK", size
scene.world = bpy.data.worlds.new("Studio")
scene.world.use_nodes = True
scene.world.node_tree.nodes["Background"].inputs["Strength"].default_value = .65
scene.render.engine = "CYCLES"
scene.cycles.samples = 16
scene.cycles.use_denoising = True
scene.view_settings.view_transform = "Standard"
scene.render.resolution_x = 2100
scene.render.resolution_y = round(2100 * (rows * 2.54 + .25) / camera.data.ortho_scale)
scene.render.resolution_percentage = 100
scene.render.filepath = str(ROOT / "Rock-Material-Swatches-v2.png")
bpy.context.preferences.filepaths.save_version = 0
readme = bpy.data.texts.new("Material library notes")
readme.write(
    "GeoStudio photo-derived seamless rock materials\n\n"
    "Append an individual Material from this file, or use the marked assets.\n"
    "All texture images are packed. Use UVs and adjust the repeat to suit the section scale.\n"
    "Each swatch repeats its own texture twice per axis for seam inspection.\n"
    "Base color comes from the photographs. Relief and roughness are visual estimates,\n"
    "not scans or measurements. Source links are recorded on each material.\n"
)
bpy.ops.wm.save_as_mainfile(filepath=str(ROOT / "GeoStudio-Rock-Materials-v2.blend"))
bpy.ops.render.render(write_still=True)
