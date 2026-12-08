# Based on the material generator by wery-oo in pemiamos/Geo-texture-system.
import json
from pathlib import Path

import bpy


CONFIG = Path(__file__).resolve().parents[1] / "src" / "config"
ROCK_MAPS = Path(__file__).resolve().parents[2] / "rock-material-study" / "maps"
ROCK_MATERIALS = json.loads((CONFIG / "rock-material-library.json").read_text(encoding="utf-8"))
SECTION_MATERIAL = json.loads((CONFIG / "section-material.json").read_text(encoding="utf-8"))


def linear_rgb(color):
    srgb = [int(color[i:i + 2], 16) / 255 for i in (1, 3, 5)]
    return tuple(c / 12.92 if c <= .04045 else ((c + .055) / 1.055) ** 2.4 for c in srgb)


def rock_map_path(rock_id, name):
    asset = ROCK_MATERIALS[rock_id]
    extension = asset.get("mapFormats", {}).get(name, asset["format"])
    return ROCK_MAPS / rock_id / f"{rock_id}_{name}.{extension}"


def rock_maps_available(rock_id):
    return all(rock_map_path(rock_id, name).is_file()
               for name in ("BaseColor", "NormalGL", "Roughness"))


def add_photo_rock(nodes, links, shader, uv, rock_id, offset):
    if any(offset):
        shift = nodes.new("ShaderNodeVectorMath")
        shift.operation = "ADD"
        shift.inputs[1].default_value = (*offset, 0)
        links.new(uv, shift.inputs[0])
        uv = shift.outputs["Vector"]

    textures = {}
    for name in ("BaseColor", "NormalGL", "Roughness"):
        texture = nodes.new("ShaderNodeTexImage")
        texture.image = bpy.data.images.load(str(rock_map_path(rock_id, name)), check_existing=True)
        texture.image.colorspace_settings.name = "sRGB" if name == "BaseColor" else "Non-Color"
        links.new(uv, texture.inputs["Vector"])
        textures[name] = texture.outputs["Color"]

    normal = nodes.new("ShaderNodeNormalMap")
    normal.uv_map = "RockUV"
    normal.inputs["Strength"].default_value = SECTION_MATERIAL["normalStrength"]
    links.new(textures["NormalGL"], normal.inputs["Color"])
    links.new(normal.outputs["Normal"], shader.inputs["Normal"])

    channels = nodes.new("ShaderNodeSeparateColor")
    links.new(textures["Roughness"], channels.inputs["Color"])
    roughness = nodes.new("ShaderNodeMath")
    roughness.operation = "MAXIMUM"
    roughness.inputs[1].default_value = SECTION_MATERIAL["minimumRoughness"]
    links.new(channels.outputs["Green"], roughness.inputs[0])
    links.new(roughness.outputs["Value"], shader.inputs["Roughness"])
    luminance = nodes.new("ShaderNodeRGBToBW")
    links.new(textures["BaseColor"], luminance.inputs["Color"])
    gain = nodes.new("ShaderNodeMapRange")
    gain.interpolation_type = "SMOOTHSTEP"
    gain.inputs["From Min"].default_value = .18
    gain.inputs["From Max"].default_value = .72
    gain.inputs["To Min"].default_value = 1
    gain.inputs["To Max"].default_value = 1 - SECTION_MATERIAL["highlightStrength"]
    links.new(luminance.outputs["Val"], gain.inputs["Value"])
    pigment = nodes.new("ShaderNodeVectorMath")
    pigment.operation = "SCALE"
    links.new(textures["BaseColor"], pigment.inputs[0])
    links.new(gain.outputs["Result"], pigment.inputs["Scale"])
    links.new(pigment.outputs["Vector"], shader.inputs["Base Color"])


def rock_material(layer, rock_textures):
    material = bpy.data.materials.new(layer["name"])
    material.use_nodes = True
    nodes, links = material.node_tree.nodes, material.node_tree.links
    shader = nodes.get("Principled BSDF")
    shader.inputs["Base Color"].default_value = (*linear_rgb(layer["color"]), 1)
    shader.inputs["Roughness"].default_value = .15 if "⚡" in layer["name"] else .93
    rock_id = layer.get("rockMaterial")
    # 贴图不入库。缺少 rock-material-study/maps/ 时保留图层纯色，不中断出图。
    if rock_textures and rock_id in ROCK_MATERIALS and rock_maps_available(rock_id):
        uv_node = nodes.new("ShaderNodeUVMap")
        uv_node.uv_map = "RockUV"
        add_photo_rock(nodes, links, shader, uv_node.outputs["UV"], rock_id, layer.get("rockTextureOffset", (0, 0)))
    return material
