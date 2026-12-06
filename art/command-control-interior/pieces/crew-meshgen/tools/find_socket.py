# Find a socket (recessed cup) centre from a vertex cloud: depth map seen from a direction, deepest pit's centroid.
# python find_socket.py verts.npy axis sign umin umax vmin vmax   (axis 0/1/2 = view axis; sign -1 = view from negative side)
import sys, numpy as np
V = np.load(sys.argv[1]); ax = int(sys.argv[2]); sg = float(sys.argv[3])
u_ax, v_ax = [i for i in range(3) if i != ax]
umin, umax, vmin, vmax = map(float, sys.argv[4:8])
m = (V[:, u_ax] >= umin) & (V[:, u_ax] <= umax) & (V[:, v_ax] >= vmin) & (V[:, v_ax] <= vmax)
P = V[m]; n = 60
iu = np.clip(((P[:, u_ax] - umin) / (umax - umin) * n).astype(int), 0, n - 1)
iv = np.clip(((P[:, v_ax] - vmin) / (vmax - vmin) * n).astype(int), 0, n - 1)
d = P[:, ax] * sg  # larger = closer to viewer
surf = np.full((n, n), -np.inf); np.maximum.at(surf, (iu, iv), d)
ok = np.isfinite(surf); top = surf[ok].max()
depth = np.where(ok, top - surf, np.nan)
thr = np.nanpercentile(depth, 85)
pit = np.argwhere(np.nan_to_num(depth) >= thr)
cu = umin + (pit[:, 0].mean() + .5) / n * (umax - umin); cv = vmin + (pit[:, 1].mean() + .5) / n * (vmax - vmin)
r = np.sqrt(len(pit) / np.pi) / n * (umax - umin)
print(f'axes u={u_ax} v={v_ax}: centre u={cu:.3f} v={cv:.3f}  rim depth surface={top*sg:.3f}  pit depth={np.nanmax(depth):.3f}  pit r~{r:.3f}')
