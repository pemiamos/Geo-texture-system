"""Render a clipped DEM block from the local GeoStudio web application."""
import json
import math
import sys
from pathlib import Path

import bpy
import numpy as np
from mathutils import Quaternion, Vector

sys.path.insert(0, str(Path(__file__).resolve().parent))
from rock_layers import SECTION_MATERIAL, rock_material


def append_section_wall(verts, faces, rim, columns, layers, side_materials, side_uvs):
    points = len(rim)
    tile_size = SECTION_MATERIAL["tileSize"]
    rim_xy = np.array([verts[k][:2] for k in rim + rim[:1]])
    distance = np.linalg.norm(np.diff(rim_xy, axis=0), axis=1)
    perimeter = distance.sum()
    repeats = max(1, math.floor(perimeter / tile_size + .5))
    texture_u = np.concatenate(([0.0], np.cumsum(distance))) / perimeter * repeats
    upper = rim
    for layer in range(len(layers)):
        lower = []
        for upper_index, heights in zip(upper, columns):
            x, y, top = verts[upper_index]
            bottom = heights[layer + 1]
            if top == bottom:
                lower.append(upper_index)
            else:
                lower.append(len(verts))
                verts.append((x, y, bottom))
        for i in range(points):
            next_point = (i + 1) % points
            left = texture_u[i]
            right = texture_u[i + 1]
            corners = tuple(dict.fromkeys(((upper[i], left), (upper[next_point], right),
                                           (lower[next_point], right), (lower[i], left))))
            if len(corners) >= 3:
                faces.append(tuple(index for index, _ in corners))
                side_materials.append(layer)
                side_uvs.extend((u, verts[index][2] / tile_size) for index, u in corners)
        upper = lower
    return upper


def create_block(job):
    grid = job["elevations"]
    rows, cols = len(grid), len(grid[0])
    width, depth, scale = (job["dimensions"][k] for k in ("width", "depth", "elevationScale"))
    low = job["dimensions"].get("baseElevation", min(min(row) for row in grid))
    verts = [(width * (j / (cols - 1) - .5), depth * (.5 - i / (rows - 1)), (z - low) * scale)
             for i, row in enumerate(grid) for j, z in enumerate(row)]
    cut = job.get("footprintMesh")
    if cut:
        verts.extend((width * (u - .5), depth * (.5 - v), (z - low) * scale)
                     for (u, v), z in zip(cut["extra"], cut["heights"]))
        faces = list(zip(cut["indices"][::3], cut["indices"][1::3], cut["indices"][2::3]))
        rims = cut["rims"]
    else:
        faces = []
        for i in range(rows - 1):
            for j in range(cols - 1):
                k = i * cols + j
                faces.extend(((k, k + cols, k + 1), (k + 1, k + cols, k + cols + 1)))
        rims = [list(range(cols)) + [i * cols + cols - 1 for i in range(1, rows)]
                + list(range(rows * cols - 2, (rows - 1) * cols - 1, -1))
                + [i * cols for i in range(rows - 2, 0, -1)]]
    top_count = len(faces)
    layers = job["layers"]
    columns = job["sectionColumns"]
    side_materials = []
    side_uvs = []
    bottom_vertices = {}
    start = 0
    for rim in rims:
        end = start + len(rim)
        bottom_rim = append_section_wall(verts, faces, rim, columns[start:end], layers, side_materials, side_uvs)
        bottom_vertices.update(zip(rim, bottom_rim))
        start = end
    if cut:
        def bottom_index(index):
            if index not in bottom_vertices:
                bottom_vertices[index] = len(verts)
                verts.append((*verts[index][:2], cut["bottom"]))
            return bottom_vertices[index]

        faces.extend((bottom_index(a), bottom_index(c), bottom_index(b)) for a, b, c in faces[:top_count])
    else:
        faces.append(tuple(bottom_rim))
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
    image_path = job_dir / job.get("surfaceFile", "surface.jpg")
    if image_path.exists():
        tex = surface.node_tree.nodes.new("ShaderNodeTexImage")
        tex.image = bpy.data.images.load(str(image_path))
        tex.image.colorspace_settings.name = "sRGB"
        surface.node_tree.links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])
        if job.get("atlasSurface"):
            # Show the pre-shaded map directly to the camera. The diffuse surface
            # still participates in shadowing and bounced light in the scene.
            emission = surface.node_tree.nodes.new("ShaderNodeEmission")
            surface.node_tree.links.new(tex.outputs["Color"], emission.inputs["Color"])
            mix = surface.node_tree.nodes.new("ShaderNodeMixShader")
            if job.get("previewCamera"):
                light_path = surface.node_tree.nodes.new("ShaderNodeLightPath")
                surface.node_tree.links.new(light_path.outputs["Is Camera Ray"], mix.inputs[0])
            else:
                mix.inputs[0].default_value = .65
            surface.node_tree.links.new(bsdf.outputs[0], mix.inputs[1])
            surface.node_tree.links.new(emission.outputs[0], mix.inputs[2])
            output = surface.node_tree.nodes.get("Material Output")
            surface.node_tree.links.new(mix.outputs[0], output.inputs["Surface"])
    uv = mesh.uv_layers.new(name="SurfaceUV")
    material_indices = np.empty(len(mesh.polygons), dtype=np.intc)
    material_indices[:top_count] = len(layers)
    side_end = top_count + len(side_materials)
    material_indices[top_count:side_end] = side_materials
    material_indices[side_end:] = len(layers) - 1
    mesh.polygons.foreach_set("material_index", material_indices)
    mesh.polygons.foreach_set("use_smooth", material_indices == len(layers))
    loop_vertices = np.empty(len(mesh.loops), dtype=np.intc)
    mesh.loops.foreach_get("vertex_index", loop_vertices)
    top_vertices = loop_vertices[:3 * top_count]
    uv_coordinates = np.zeros((len(mesh.loops), 2), dtype=np.float32)
    if cut:
        top_xy = np.asarray(verts, dtype=np.float32)[top_vertices, :2]
        uv_coordinates[:len(top_vertices), :2] = top_xy / (width, depth) + .5
    else:
        uv_coordinates[:len(top_vertices), 0] = (top_vertices % cols) / (cols - 1)
        uv_coordinates[:len(top_vertices), 1] = 1 - (top_vertices // cols) / (rows - 1)
    uv.data.foreach_set("uv", uv_coordinates.ravel())
    rock_uv = mesh.uv_layers.new(name="RockUV", do_init=False)
    mesh.uv_layers["SurfaceUV"].active_render = True
    uv_coordinates.fill(0)
    side_loops = slice(len(top_vertices), len(top_vertices) + len(side_uvs))
    uv_coordinates[side_loops] = side_uvs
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


def configure_cycles_device(scene):
    prefs = bpy.context.preferences.addons["cycles"].preferences
    for backend in ("OPTIX", "CUDA", "HIP", "ONEAPI", "METAL"):
        try:
            prefs.compute_device_type = backend
            devices = prefs.get_devices_for_type(backend)
        except (RuntimeError, TypeError):
            continue
        if any(device.type == backend for device in devices):
            for device in devices:
                device.use = device.type == backend
            scene.cycles.device = "GPU"
            return backend
    return "CPU"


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
preview_camera = job.get("previewCamera")
view = Vector(job["view"]).normalized()
if preview_camera:
    camera.location = Vector(preview_camera["position"])
    camera.rotation_mode = "QUATERNION"
    camera.rotation_quaternion = Quaternion(preview_camera["orientation"]).normalized()
    camera.data.type = "PERSP"
    camera.data.sensor_fit = "VERTICAL"
    camera.data.lens = camera.data.sensor_height / (2 * math.tan(math.radians(preview_camera["verticalFov"]) / 2))
    camera.data.clip_start, camera.data.clip_end = .1, 100
    aspect = preview_camera["aspect"]
    long_edge = 6000
    output_size = (long_edge, round(long_edge / aspect)) if aspect >= 1 else (round(long_edge * aspect), long_edge)
else:
    camera.location = center + view * 40
    camera.rotation_euler = (-view).to_track_quat("-Z", "Y").to_euler()
    camera.data.type = "ORTHO"
    inv = camera.rotation_euler.to_matrix().transposed()
    points = [inv @ (p - center) for p in corners]
    camera.data.ortho_scale = 2.2 * max(max(abs(p.x), abs(p.y) * 1.5) for p in points)
    output_size = (1800, 1200)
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
if preview_camera and job.get("atlasSurface") and lighting and lighting["ambient"] > 0 and view.xy.length > .05:
    # Keep backlit rock walls legible without altering the pre-shaded map.
    fill_direction = view.xy.normalized()
    bpy.ops.object.light_add(type="SUN")
    fill = bpy.context.object
    fill.name = "Section fill"
    fill.data.energy = lighting["ambient"] * 1.2
    fill.data.angle = math.radians(28)
    fill.rotation_euler = Vector((-fill_direction.x, -fill_direction.y, -.25)).to_track_quat("-Z", "Y").to_euler()
scene.render.engine = "CYCLES"
try:
    scene.view_settings.view_transform = "Standard" if preview_camera or job.get("atlasSurface") else "AgX"
except TypeError:
    scene.view_settings.view_transform = "Standard"
scene.cycles.samples = 32 if lighting else 8
scene.cycles.adaptive_threshold = .035
scene.cycles.time_limit = 60
scene.cycles.use_denoising = True
backend = "CPU"
if preview_camera:
    scene.cycles.samples = 64
    scene.cycles.adaptive_min_samples = 8
    scene.cycles.adaptive_threshold = .025
    scene.cycles.filter_width = 1.1
    scene.cycles.time_limit = 240
    backend = configure_cycles_device(scene)
    scene.cycles.denoising_use_gpu = backend != "CPU"
scene.render.resolution_x, scene.render.resolution_y = output_size
scene.render.resolution_percentage = 100
scene.render.film_transparent = True
scene.render.image_settings.file_format = "PNG"
scene.render.image_settings.color_mode = "RGBA"
scene.render.filepath = str(job_dir / "render.png")
if job.get("attribution"):
    scene.render.use_stamp = not preview_camera
    for field in scene.render.bl_rna.properties:
        if field.identifier.startswith("use_stamp_"):
            setattr(scene.render, field.identifier, field.identifier == "use_stamp_note")
    rock_enabled = job.get("rockTexturesEnabled")
    notes = [job["attribution"]]
    if rock_enabled:
        suffixes = {"representative": " [representative]", "unmatched": " [material unavailable]",
                    "unknown": " [lithology unknown]"}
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
print(f"GeoStudio Cycles backend: {backend}", flush=True)
try:
    bpy.ops.render.render(write_still=True)
except RuntimeError as error:
    if backend == "CPU":
        raise
    print(f"GeoStudio Cycles GPU failed, retrying on CPU: {error}", flush=True)
    scene.cycles.device = "CPU"
    scene.cycles.denoising_use_gpu = False
    bpy.ops.render.render(write_still=True)
