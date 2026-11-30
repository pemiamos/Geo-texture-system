"""Render a clipped DEM block from the local GeoStudio web application."""
import json
import math
import sys
from itertools import accumulate
from pathlib import Path

import bpy
import numpy as np
from mathutils import Vector

sys.path.insert(0, str(Path(__file__).resolve().parent))
from rock_layers import SECTION_MATERIAL, rock_material
from section_contacts import section_contact_offset


def create_block(job):
    grid = job["elevations"]
    rows, cols = len(grid), len(grid[0])
    width, depth, scale = (job["dimensions"][k] for k in ("width", "depth", "elevationScale"))
    low = job["dimensions"].get("baseElevation", min(min(row) for row in grid))
    verts = [(width * (j / (cols - 1) - .5), depth * (.5 - i / (rows - 1)), (z - low) * scale)
             for i, row in enumerate(grid) for j, z in enumerate(row)]
    faces = []
    for i in range(rows - 1):
        for j in range(cols - 1):
            k = i * cols + j
            faces.append((k, k + cols, k + cols + 1, k + 1))
    top_count = len(faces)
    rim = (list(range(cols)) + [i * cols + cols - 1 for i in range(1, rows)]
           + list(range(rows * cols - 2, (rows - 1) * cols - 1, -1))
           + [i * cols for i in range(rows - 2, 0, -1)])
    section_top = min(0, min(v[2] for v in verts))
    section_depth = .18 * max(width, depth)
    layers = job["layers"]
    sourced_fractions = job.get("layerFractions")
    fractions = sourced_fractions or [1 / len(layers)] * len(layers)
    layer_depths = [0.0, *(section_depth * fraction for fraction in accumulate(fractions))]
    points = len(rim)
    upper = rim
    for boundary, layer_depth in enumerate(layer_depths[1:], start=1):
        lower = range(len(verts), len(verts) + points)
        for k in rim:
            x, y, _ = verts[k]
            offset = 0.0 if sourced_fractions else section_contact_offset(layer_depths, boundary, x, -y)
            verts.append((x, y, section_top - layer_depth + offset))
        for i in range(points):
            next_point = (i + 1) % points
            faces.append((upper[i], upper[next_point], lower[next_point], lower[i]))
        upper = lower
    faces.append(tuple(upper))
    mesh = bpy.data.meshes.new("Sampled terrain")
    mesh.from_pydata(verts, [], faces)
    mesh.update()
    obj = bpy.data.objects.new("Terrain block", mesh)
    bpy.context.collection.objects.link(obj)
    bpy.context.view_layer.update()
    for layer in layers:
        mesh.materials.append(rock_material(layer, job.get("rockTexturesEnabled")))
    surface = bpy.data.materials.new("Terrain surface")
    surface.use_nodes = True
    obj.data.materials.append(surface)
    bsdf = surface.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = (.73, .73, .73, 1) if job.get("demGrayMode") else (.28, .34, .23, 1)
    bsdf.inputs["Roughness"].default_value = .96
    image_path = job_dir / "surface.jpg"
    if image_path.exists():
        tex = surface.node_tree.nodes.new("ShaderNodeTexImage")
        tex.image = bpy.data.images.load(str(image_path))
        surface.node_tree.links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])
        if job.get("atlasSurface"):
            # The cartographic plate already contains directional shading. Keep its
            # colour legible while allowing scene lighting to describe the block.
            emission = surface.node_tree.nodes.new("ShaderNodeEmission")
            surface.node_tree.links.new(tex.outputs["Color"], emission.inputs["Color"])
            mix = surface.node_tree.nodes.new("ShaderNodeMixShader")
            mix.inputs[0].default_value = .65
            surface.node_tree.links.new(bsdf.outputs[0], mix.inputs[1])
            surface.node_tree.links.new(emission.outputs[0], mix.inputs[2])
            output = surface.node_tree.nodes.get("Material Output")
            surface.node_tree.links.new(mix.outputs[0], output.inputs["Surface"])
    uv = mesh.uv_layers.new(name="SurfaceUV")
    material_indices = np.empty(len(mesh.polygons), dtype=np.intc)
    material_indices[:top_count] = len(layers)
    material_indices[top_count:-1] = np.repeat(np.arange(len(layers)), points)
    material_indices[-1] = len(layers) - 1
    mesh.polygons.foreach_set("material_index", material_indices)
    mesh.polygons.foreach_set("use_smooth", material_indices == len(layers))
    loop_vertices = np.empty(len(mesh.loops), dtype=np.intc)
    mesh.loops.foreach_get("vertex_index", loop_vertices)
    top_vertices = loop_vertices[:4 * top_count]
    uv_coordinates = np.zeros((len(mesh.loops), 2), dtype=np.float32)
    uv_coordinates[:len(top_vertices), 0] = (top_vertices % cols) / (cols - 1)
    uv_coordinates[:len(top_vertices), 1] = 1 - (top_vertices // cols) / (rows - 1)
    uv.data.foreach_set("uv", uv_coordinates.ravel())
    rock_uv = mesh.uv_layers.new(name="RockUV", do_init=False)
    mesh.uv_layers["SurfaceUV"].active_render = True
    tile_size = SECTION_MATERIAL["tileSize"]
    perimeter = 2 * (width + depth)
    repeats = max(1, math.floor(perimeter / tile_size + .5))
    rim_xy = np.array([verts[k][:2] for k in rim + rim[:1]])
    distance = np.linalg.norm(np.diff(rim_xy, axis=0), axis=1)
    u = np.concatenate(([0.0], np.cumsum(distance))) / perimeter * repeats
    strip_u = np.column_stack((u[:-1], u[1:], u[1:], u[:-1])).ravel()
    side_loops = slice(4 * top_count, 4 * (top_count + points * len(layers)))
    elevations = np.asarray(verts, dtype=np.float32)[:, 2]
    uv_coordinates.fill(0)
    uv_coordinates[side_loops, 0] = np.tile(strip_u, len(layers))
    uv_coordinates[side_loops, 1] = elevations[loop_vertices[side_loops]] / tile_size
    rock_uv.data.foreach_set("uv", uv_coordinates.ravel())
    return obj


def create_urban_meshes(layers):
    names = {"roads": "Road network", "bridges": "Bridges", "buildings": "Building volumes"}
    for layer in layers:
        name = names[layer["kind"]]
        points = layer["positions"]
        indices = layer["indices"]
        verts = [(x, -z, y) for x, y, z in zip(points[::3], points[1::3], points[2::3])]
        faces = list(zip(indices[::3], indices[1::3], indices[2::3]))
        mesh = bpy.data.meshes.new(name)
        mesh.from_pydata(verts, [], faces)
        mesh.update()
        obj = bpy.data.objects.new(name, mesh)
        bpy.context.collection.objects.link(obj)
        material = bpy.data.materials.new(name)
        material.use_nodes = True
        channels = [int(layer["color"][i:i + 2], 16) / 255 for i in (1, 3, 5)]
        color = tuple(v / 12.92 if v <= .04045 else ((v + .055) / 1.055) ** 2.4 for v in channels) + (1,)
        bsdf = material.node_tree.nodes.get("Principled BSDF")
        bsdf.inputs["Base Color"].default_value = color
        bsdf.inputs["Roughness"].default_value = 1
        if layer["kind"] != "buildings":
            bsdf.inputs["Emission Color"].default_value = color
            bsdf.inputs["Emission Strength"].default_value = .4
            obj.visible_shadow = False
        mesh.materials.append(material)


job_dir = Path(sys.argv[-1])
job = json.loads((job_dir / "terrain.json").read_text(encoding="utf-8"))
bpy.ops.wm.read_factory_settings(use_empty=True)
obj = create_block(job)
urban_meshes = job.get("urbanMeshes", [])
if job.get("buildingMeshColor"):
    urban_meshes.append({
        "kind": "buildings",
        "color": job["buildingMeshColor"],
        "positions": np.fromfile(job_dir / "building-vertices.f32", dtype="<f4").tolist(),
        "indices": np.fromfile(job_dir / "building-indices.u32", dtype="<u4").tolist(),
    })
create_urban_meshes(urban_meshes)
corners = [Vector(p) for p in obj.bound_box]
center = sum(corners, Vector()) / 8
scene = bpy.context.scene
bpy.ops.object.camera_add()
camera = bpy.context.object
view = Vector(job["view"]).normalized()
camera.location = center + view * 40
camera.rotation_euler = (-view).to_track_quat("-Z", "Y").to_euler()
camera.data.type = "ORTHO"
inv = camera.rotation_euler.to_matrix().transposed()
points = [inv @ (p - center) for p in corners]
camera.data.ortho_scale = 2.2 * max(max(abs(p.x), abs(p.y) * 1.5) for p in points)
scene.camera = camera
scene.world = bpy.data.worlds.new("Soft daylight")
scene.world.use_nodes = True
ambient = scene.world.node_tree.nodes.get("Background")
ambient.inputs["Color"].default_value = (1, 1, 1, 1) if job.get("demGrayMode") else (.81, .86, 1, 1)
lighting = job.get("lighting")
ambient.inputs["Strength"].default_value = lighting["ambient"] if lighting else .8
bpy.ops.object.light_add(type="SUN")
sun = bpy.context.object
if lighting:
    azimuth = math.radians(lighting["azimuth"])
    altitude = math.radians(lighting["altitude"])
    key = Vector((math.sin(azimuth) * math.cos(altitude),
                  math.cos(azimuth) * math.cos(altitude), math.sin(altitude)))
    sun.data.energy = lighting["energy"]
    sun.data.angle = math.radians(lighting["softness"])
else:
    key = Vector((view.x + view.y * .95, view.y - view.x * .95, .95))
    sun.data.energy = 3
    sun.data.angle = math.radians(12)
sun.rotation_euler = (-key).to_track_quat("-Z", "Y").to_euler()
scene.render.engine = "CYCLES"
try:
    scene.view_settings.view_transform = "Standard" if job.get("atlasSurface") else "AgX"
except TypeError:
    scene.view_settings.view_transform = "Standard"
scene.cycles.samples = 32 if lighting else 8
scene.cycles.adaptive_threshold = .035
scene.cycles.time_limit = 60
scene.cycles.use_denoising = True
scene.render.resolution_x, scene.render.resolution_y = 1800, 1200
scene.render.resolution_percentage = 100
scene.render.film_transparent = True
scene.render.image_settings.file_format = "PNG"
scene.render.image_settings.color_mode = "RGBA"
scene.render.filepath = str(job_dir / "render.png")
if job.get("attribution"):
    scene.render.use_stamp = True
    for field in scene.render.bl_rna.properties:
        if field.identifier.startswith("use_stamp_"):
            setattr(scene.render, field.identifier, field.identifier == "use_stamp_note")
    rock_enabled = job.get("rockTexturesEnabled")
    notes = [job["attribution"]]
    if rock_enabled:
        suffixes = {"representative": " [representative]", "unknown": " [lithology unknown]"}
        basis = {"name": " [unit name]", "surface": " [mapped at surface]",
                 "inferred": " [inferred]", "schematic": " [schematic]"}
        labels = [f"{index}. {layer['rockMaterial']}{suffixes.get(layer.get('rockMaterialMatch'), '')}"
                  f"{basis.get(layer.get('rockBasis'), '')}"
                  for index, layer in enumerate(job["layers"], start=1)]
        notes.append("Rock textures, top to bottom (GeoDIL / Poly Haven / USGS):")
        notes.extend(" | ".join(labels[i:i + 3]) for i in range(0, len(labels), 3))
    elif rock_enabled is False:
        notes.append("Rock textures off: flat colors")
    scene.render.stamp_note_text = "\n".join(notes)
    scene.render.stamp_font_size = 13
bpy.ops.render.render(write_still=True)
