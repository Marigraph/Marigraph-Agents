# A brass tide-predicting machine drawing a curve in ink. Run:
# blender -b -P art/machine.py -- out.png 1600 64
import bpy, math, sys, random
from mathutils import Vector
args = sys.argv[sys.argv.index("--") + 1:]
OUT, W, SAMPLES = args[0], int(args[1]), int(args[2])
random.seed(4)
bpy.ops.wm.read_factory_settings(use_empty=True)
S = bpy.context.scene

def mat(name, color, metal=0.0, rough=0.5, bump=0.0, scale=40):
    m = bpy.data.materials.new(name); m.use_nodes = True
    nt = m.node_tree; b = nt.nodes["Principled BSDF"]
    b.inputs["Base Color"].default_value = (*color, 1)
    b.inputs["Metallic"].default_value = metal
    b.inputs["Roughness"].default_value = rough
    if bump:
        n = nt.nodes.new("ShaderNodeTexNoise"); n.inputs["Scale"].default_value = scale
        n.inputs["Detail"].default_value = 8
        bp = nt.nodes.new("ShaderNodeBump"); bp.inputs["Strength"].default_value = bump
        bp.inputs["Distance"].default_value = 0.02
        nt.links.new(n.outputs["Fac"], bp.inputs["Height"])
        nt.links.new(bp.outputs["Normal"], b.inputs["Normal"])
    return m

BRASS = mat("brass", (0.83, 0.56, 0.20), 1, 0.24, 0.06, 90)
BRASS2 = mat("brass_dark", (0.62, 0.38, 0.13), 1, 0.36, 0.1, 60)
STEEL = mat("steel", (0.55, 0.6, 0.64), 1, 0.25)
WOOD = mat("wood", (0.10, 0.035, 0.018), 0, 0.32, 0.12, 14)
PAPER = mat("paper", (0.93, 0.93, 0.86), 0, 0.85, 0.04, 200)
INK = mat("ink", (0.012, 0.03, 0.10), 0, 0.25)
MAG = mat("magenta", (0.55, 0.01, 0.16), 0, 0.4)
GRID = mat("grid", (0.40, 0.62, 0.74), 0, 0.8)
CORD = mat("cord", (0.62, 0.05, 0.16), 0, 0.7)
WALL = mat("wall", (0.36, 0.60, 0.72), 0, 0.95, 0.05, 6)

def add(o, m, smooth=True):
    o.data.materials.append(m)
    if smooth and o.type == "MESH":
        for p in o.data.polygons: p.use_smooth = True
        e = o.modifiers.new("e", "EDGE_SPLIT"); e.split_angle = math.radians(35)
    return o
def cyl(r, d, loc, m, rot=(math.pi/2, 0, 0), v=96):
    bpy.ops.mesh.primitive_cylinder_add(radius=r, depth=d, location=loc, rotation=rot, vertices=v)
    o = bpy.context.object
    b = o.modifiers.new("b", "BEVEL"); b.width = min(0.012, d*0.2); b.segments = 3; b.limit_method = "ANGLE"
    return add(o, m)
def box(size, loc, m, bev=0.02):
    bpy.ops.mesh.primitive_cube_add(size=1, location=loc); o = bpy.context.object
    o.scale = size; bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    b = o.modifiers.new("b", "BEVEL"); b.width = bev; b.segments = 3
    return add(o, m)
def torus(R, r, loc, m, rot=(math.pi/2, 0, 0)):
    bpy.ops.mesh.primitive_torus_add(major_radius=R, minor_radius=r, location=loc, rotation=rot, major_segments=128, minor_segments=16)
    return add(bpy.context.object, m)
def curve(pts, r, m, cyclic=False):
    c = bpy.data.curves.new("c", "CURVE"); c.dimensions = "3D"; c.bevel_depth = r; c.bevel_resolution = 4
    s = c.splines.new("POLY"); s.points.add(len(pts) - 1)
    for p, q in zip(s.points, pts): p.co = (*q, 1)
    s.use_cyclic_u = cyclic
    o = bpy.data.objects.new("c", c); S.collection.objects.link(o); c.materials.append(m); return o

def gear(x, z, r, y, a0=0.0, spokes=5, m=BRASS):
    n = int(r * 56)
    pts = []
    for i in range(n):
        for k, rr in ((0, r), (0.28, r), (0.42, r + 0.045), (0.72, r + 0.045)):
            a = a0 + (i + k) / n * math.tau
            pts.append((rr * math.cos(a), rr * math.sin(a)))
    N = len(pts); inner = r * 0.82; vs = []; fs = []
    for yy in (-0.04, 0.04):
        vs += [(p[0], yy, p[1]) for p in pts]
        vs += [(inner * math.cos(math.atan2(p[1], p[0])), yy, inner * math.sin(math.atan2(p[1], p[0]))) for p in pts]
    for i in range(N):
        j = (i + 1) % N
        fs += [(i, j, N + j, N + i), (2*N + j, 2*N + i, 3*N + i, 3*N + j), (j, i, 2*N + i, 2*N + j), (N + i, N + j, 3*N + j, 3*N + i)]
    me = bpy.data.meshes.new("g"); me.from_pydata(vs, [], fs); me.update()
    o = bpy.data.objects.new("g", me); S.collection.objects.link(o); o.location = (x, y, z); me.materials.append(m)
    for s in range(spokes):
        a = a0 + s / spokes * math.tau
        b = box((inner * 0.98, 0.045, 0.05 + r * 0.05), (x + math.cos(a) * inner / 2, y, z + math.sin(a) * inner / 2), m, 0.008)
        b.rotation_euler = (0, -a, 0)
    cyl(r * 0.2, 0.13, (x, y, z), BRASS2); cyl(0.045, 0.3, (x, y, z), STEEL)

# room
box((60, 0.2, 40), (0, 5.2, 8), WALL, 0)
box((60, 14, 0.3), (0, 0, -0.15), WOOD, 0.02)
# frame
X0, X1 = 0.2, 6.6
box((7.3, 1.7, 0.34), (3.4, 0.1, 0.17), WOOD, 0.05)
for x in (X0, X1):
    cyl(0.1, 5.0, (x, 0.35, 2.8), BRASS, (0, 0, 0)); cyl(0.19, 0.12, (x, 0.35, 0.42), BRASS2, (0, 0, 0))
    bpy.ops.mesh.primitive_uv_sphere_add(radius=0.17, location=(x, 0.35, 5.4), segments=48, ring_count=24); add(bpy.context.object, BRASS)
for z in (5.05, 2.62):
    box((X1 - X0 + 0.3, 0.12, 0.2), (3.4, 0.42, z), BRASS2, 0.03)

# wheels: top and bottom rows, each a different size, as the constituents of a tide
top = [(1.0, 0.52), (2.15, 0.40), (3.2, 0.56), (4.35, 0.44), (5.5, 0.55)]
bot = [(1.58, 0.42), (2.68, 0.52), (3.78, 0.40), (4.92, 0.50)]
path = [(0.42, 2.0)]
def pulley(x, z, r):
    cyl(r, 0.07, (x, -0.12, z), BRASS2); torus(r, 0.03, (x, -0.16, z), BRASS); torus(r, 0.03, (x, -0.08, z), BRASS)
    cyl(0.05, 0.4, (x, -0.1, z), STEEL)
for i, (x, r) in enumerate(top):
    z = 4.45; gear(x, z, r, 0.18, i * 0.37, 5 + i % 2)
    a = 0.9 + i * 1.3; px, pz = x + math.cos(a) * r * .3, z + math.sin(a) * r * .3
    pulley(px, pz, 0.24); path.append(("t", px, pz))
    if i < len(bot):
        x2, r2 = bot[i]; z2 = 3.22; gear(x2, z2, r2, 0.18, i * 0.5, 6)
        a = 2.2 + i * 1.7; px, pz = x2 + math.cos(a) * r2 * .3, z2 + math.sin(a) * r2 * .3
        pulley(px, pz, 0.24); path.append(("b", px, pz))
# cord threaded over and under
pts = [(0.62, -0.12, 2.62)]
for p in path[1:]:
    k, px, pz = p
    for s in range(17):
        t = s / 16
        a = math.pi * (1 - t) if k == "t" else math.pi * (1 + t)
        pts.append((px + 0.255 * math.cos(a), -0.12, pz + 0.255 * math.sin(a)))
PENX = pts[-1][0]
def tide(x):
    return 0.27 * math.sin(x * 2.1 + .5) + 0.17 * math.sin(x * 4.3 + 1.1) + 0.08 * math.sin(x * 7.9)
# paper drum laid flat as a slanted chart in front
PZ, H = 1.42, 1.75
box((6.3, 0.05, H), (3.3, -0.36, PZ), PAPER, 0.004)
for i in range(22): box((0.008, 0.004, H * .96), (0.3 + i * 0.29, -0.388, PZ), GRID, 0)
for i in range(7): box((6.2, 0.004, 0.008), (3.3, -0.388, PZ - H * .42 + i * H * .14), GRID, 0)
for x in (0.08, 6.52):
    cyl(0.17, H + .3, (x, -0.36, PZ), BRASS, (0, 0, 0)); cyl(0.22, 0.08, (x, -0.36, PZ + H/2 + .16), BRASS2, (0, 0, 0)); cyl(0.22, 0.08, (x, -0.36, PZ - H/2 - .14), BRASS2, (0, 0, 0))
PENX = min(PENX, 5.7)
curve([(0.25 + i / 300 * (PENX - 0.25), -0.392, PZ + tide(0.25 + i / 300 * (PENX - 0.25))) for i in range(301)], 0.016, INK)
# measured marks in magenta, set after the ink
for i in range(9):
    x = 0.55 + i * 0.42; z = PZ + tide(x) + random.uniform(-.07, .07)
    torus(0.05, 0.010, (x, -0.396, z), MAG)
# pen carriage
pz = PZ + tide(PENX)
pts.append((PENX, -0.12, 2.7)); pts.append((PENX, -0.42, 2.5)); pts.append((PENX, -0.5, pz + 0.42))
curve(pts, 0.014, CORD)
cyl(0.045, 0.62, (PENX, -0.52, pz + 0.36), BRASS, (0.12, 0, 0)); cyl(0.075, 0.2, (PENX, -0.55, pz + 0.5), BRASS2, (0.12, 0, 0))
bpy.ops.mesh.primitive_cone_add(radius1=0.045, radius2=0.004, depth=0.14, location=(PENX, -0.455, pz + 0.0), rotation=(math.pi + 0.12, 0, 0)); add(bpy.context.object, STEEL)
box((0.5, 0.05, 0.05), (PENX, -0.5, pz + 0.62), STEEL, 0.01)
# crank
cyl(0.05, 0.5, (6.95, 0.0, 2.62), STEEL, (0, math.pi/2, 0)); torus(0.42, 0.035, (7.15, 0, 2.62), BRASS, (0, math.pi/2, 0))
box((0.05, 0.8, 0.06), (7.15, 0, 2.62), BRASS, 0.01); cyl(0.05, 0.3, (7.3, -0.38, 2.62), WOOD, (0, math.pi/2, 0))

# light: tall window from the left
def area(loc, size, e, color, target=(3.2, 0, 2.6)):
    d = bpy.data.lights.new("a", "AREA"); d.energy = e; d.size = size; d.color = color
    o = bpy.data.objects.new("a", d); S.collection.objects.link(o); o.location = loc
    o.rotation_euler = (Vector(target) - Vector(loc)).to_track_quat("-Z", "Y").to_euler()
area((-6, -6, 8), 3.0, 1500, (1, 0.95, 0.86)); area((9, -7, 5), 5, 420, (0.75, 0.88, 1)); area((3, -2, 11), 4, 420, (1, 0.97, 0.9))
w = bpy.data.worlds.new("w"); S.world = w; w.use_nodes = True
w.node_tree.nodes["Background"].inputs[0].default_value = (0.62, 0.78, 0.88, 1); w.node_tree.nodes["Background"].inputs[1].default_value = 0.55

cam = bpy.data.cameras.new("cam"); co = bpy.data.objects.new("cam", cam); S.collection.objects.link(co); S.camera = co
cam.lens = 41; co.location = (0.7, -14.6, 3.7); tgt = Vector((1.35, 0, 2.7))
co.rotation_euler = (tgt - co.location).to_track_quat("-Z", "Y").to_euler()
cam.dof.use_dof = True; cam.dof.focus_distance = 14.6; cam.dof.aperture_fstop = 2.0
if len(args) > 3:
    cam.lens = 70; co.location = (3.6, -7.4, 2.7); tgt = Vector((4.35, 0, 1.95)); co.rotation_euler = (tgt - co.location).to_track_quat("-Z", "Y").to_euler(); cam.dof.focus_distance = 7.0; cam.dof.aperture_fstop = 1.2
S.render.engine = "CYCLES"; S.cycles.samples = SAMPLES; S.cycles.use_denoising = True
try:
    p = bpy.context.preferences.addons["cycles"].preferences; p.compute_device_type = "OPTIX"; p.get_devices()
    for d in p.devices: d.use = True
    S.cycles.device = "GPU"
except Exception as e: print("CPU", e)
S.view_settings.view_transform = "AgX"; S.view_settings.look = "AgX - Medium High Contrast"; S.view_settings.exposure = 0.25
S.render.resolution_x = W; S.render.resolution_y = int(W * 0.56); S.render.filepath = OUT
bpy.ops.render.render(write_still=True)
