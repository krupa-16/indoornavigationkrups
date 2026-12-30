import React, { useState as state, useEffect, useRef } from "react";
import { createRoot } from "react-dom/client";
import {
  Navigation,
  ArrowRight,
  Building2,
  Plus,
  LogOut,
  MapPin,
  Settings2,
  ChevronLeft,
  LockKeyhole,
  LocateFixed,
  Route,
  Search,
  Volume2,
  VolumeX,
  Layers,
  Camera,
  ArrowDownUp,
  Footprints,
  Minus,
  Maximize,
  Compass,
} from "lucide-react";
import { api, label, query, upload } from "./api";
import Admin from "./Admin";
import Live from "./Live";
import "./style.css";

function Illustration() {
  return (
    <svg className="illustration" aria-hidden="true" viewBox="0 0 490 280">
      <defs>
        <pattern
          id="lines"
          width="26"
          height="26"
          patternUnits="userSpaceOnUse"
        >
          <path d="M0 26V0H26" fill="none" stroke="#91bcb6" strokeWidth="1" />
        </pattern>
      </defs>
      <g transform="translate(239 31) matrix(1 .52 -1 .52 0 0)">
        {[33, 18, 0].map((y) => (
          <rect
            key={y}
            x={y}
            y={y}
            width="202"
            height="202"
            rx="9"
            fill={y ? "#b1dfce" : "#fafff9"}
            stroke="#578d83"
            strokeWidth="1.8"
          />
        ))}
        <rect width="202" height="202" fill="url(#lines)" />
        {[
          [9, 10, 66, 44],
          [85, 10, 45, 44],
          [141, 10, 50, 44],
          [9, 93, 45, 99],
          [96, 93, 34, 40],
          [96, 143, 34, 49],
          [141, 93, 50, 99],
        ].map(([x, y, w, h]) => (
          <g key={x + "-" + y}>
            <path
              d={["M", x, y, "h", w, "v", h, "h", -w, "z"].join(" ")}
              fill="#97ccb6"
              stroke="#477c71"
            />
            <rect
              x={x - 6}
              y={y - 6}
              width={w}
              height={h}
              fill="#d8f2de"
              stroke="#477c71"
            />
          </g>
        ))}
        <path
          d="M75 178V71H166"
          fill="none"
          stroke="#00674f"
          strokeWidth="7"
          strokeLinejoin="round"
          strokeLinecap="round"
        />
        <circle
          cx="75"
          cy="178"
          r="12"
          fill="#0b634b"
          stroke="white"
          strokeWidth="4"
        />
      </g>
      <path
        d="M334 155C325 140 301 122 301 100a33 33 0 1 1 66 0c0 22-25 42-33 55"
        fill="#ff7147"
        stroke="#80351e"
        strokeWidth="2"
      />
      <circle cx="334" cy="100" r="12" fill="white" />
    </svg>
  );
}
function App() {
  const [info, set] = state(null),
    [id, select] = state(""),
    [detail, show] = state(null),
    [edit, editing] = state(false),
    [err, error] = state(""),
    [busy, loading] = state(false),
    [filter, search] = state("");
  const login = useRef(),
    create = useRef();
  async function run(fn) {
    loading(true);
    error("");
    try {
      return await fn();
    } catch (e) {
      error(e.message);
      throw e;
    } finally {
      loading(false);
    }
  }
  async function refresh(next = id) {
    const data = await api("buildings");
    const d = next ? await api("buildings/" + next) : null;
    set(data);
    show(d);
    select(next);
  }
  useEffect(() => {
    run(() => refresh()).catch(() => {});
  }, []);
  const act = (fn) => () => run(fn).catch(() => {});
  const home = () => {
    editing(false);
    search("");
    return refresh("");
  };
  const open = async (key) => {
    await refresh(key);
    editing(false);
  };
  const submit = (ref, fn) => async (e) => {
    e.preventDefault();
    let data = Object.fromEntries(new FormData(e.currentTarget));
    try {
      await run(() => fn(data));
      ref.current.close();
    } catch {}
  };
  const dialog = (ref, title, fields, fn, go) => (
    <dialog ref={ref} onClose={() => error("")}>
      <form onSubmit={submit(ref, fn)}>
        <h2>{title}</h2>
        {fields}
        {err && <p className="warning">{err}</p>}
        <div className="row">
          <button disabled={busy}>{go}</button>
          <button
            type="button"
            className="light"
            onClick={() => ref.current.close()}
          >
            Cancel
          </button>
        </div>
      </form>
    </dialog>
  );
  return (
    <>
      <header>
        <div className="wrap row between">
          <button className="brand" onClick={act(home)}>
            <span>
              <Navigation size={21} fill="currentColor" />
            </span>
            Wayline
          </button>
          <div className="row">
            {info?.admin ? (
              <button
                className="light"
                onClick={act(async () => {
                  await api("logout", {});
                  await home();
                })}
              >
                <LogOut />
                Sign out
              </button>
            ) : (
              <button
                className="light"
                onClick={() => {
                  error("");
                  login.current.showModal();
                }}
              >
                <LockKeyhole />
                Admin
              </button>
            )}
          </div>
        </div>
      </header>
      <main className="wrap">
        {err && (
          <div role="alert" className="warning row between">
            {err}
            <button className="link" onClick={() => error("")}>
              Dismiss
            </button>
          </div>
        )}
        {!info ? (
          <button onClick={act(() => refresh())}>
            {busy ? "Loading…" : "Retry"}
          </button>
        ) : !id ? (
          <>
            <section className="hero">
              <div>
                <div className="eyebrow">
                  <Compass /> Indoor navigation
                </div>
                <h1>
                  Find your way
                  <br />
                  inside.
                </h1>
                <p>Choose a building and follow a route by map or camera.</p>
              </div>
              <Illustration />
            </section>
            <div className="row between">
              <h2>{info.admin ? "Manage buildings" : "Choose a building"}</h2>
              {info.admin && (
                <div className="row">
                  <label className="button light">
                    Import
                    <input
                      hidden
                      type="file"
                      accept=".zip,.json"
                      onChange={(e) => {
                        let f = e.target.files[0];
                        e.target.value = "";
                        if (f)
                          act(async () => {
                            const d = await api("admin/restore", upload(f));
                            await open(d.environment_id);
                            editing(true);
                          })();
                      }}
                    />
                  </label>
                  <button
                    onClick={() => {
                      error("");
                      create.current.showModal();
                    }}
                  >
                    <Plus />
                    New building
                  </button>
                </div>
              )}
            </div>
            {info.buildings.length > 3 && (
              <label className="row">
                <Search />
                <input
                  placeholder="Search buildings"
                  value={filter}
                  onChange={(e) => search(e.target.value)}
                />
              </label>
            )}
            <section className="tiles">
              {info.buildings
                .filter((b) =>
                  b.name.toLowerCase().includes(filter.toLowerCase()),
                )
                .map((b) => (
                  <button
                    className="tile"
                    key={b.environment_id}
                    onClick={act(() => open(b.environment_id))}
                  >
                    <span className="icon">
                      <Building2 />
                    </span>
                    <span>
                      <strong>{b.name}</strong>
                      <small>
                        {b.building_type}
                        {info.admin &&
                          (b.is_published ? " · Published" : " · Draft")}
                      </small>
                    </span>
                    <ArrowRight />
                  </button>
                ))}
            </section>
            {!info.buildings.length && (
              <section className="empty">
                <Building2 />
                <h3>
                  {info.admin
                    ? "Create your first building"
                    : "No maps published yet"}
                </h3>
                <p>
                  {info.admin
                    ? "Start with a walkthrough video or add places manually."
                    : "Published buildings will appear here. Administrators can sign in above to create a map."}
                </p>
              </section>
            )}
          </>
        ) : (
          <>
            <div className="row between">
              <button className="link" onClick={act(home)}>
                <ChevronLeft />
                Buildings
              </button>
              {info.admin && (
                <button className="light" onClick={() => editing(!edit)}>
                  {edit ? (
                    <>
                      <Route />
                      Preview route
                    </>
                  ) : (
                    <>
                      <Settings2 />
                      Manage map
                    </>
                  )}
                </button>
              )}
            </div>
            <h2>
              {detail.env.name}{" "}
              {info.admin && (
                <small className="badge">
                  {detail.env.is_published ? "Published" : "Draft"}
                </small>
              )}
            </h2>
            {edit ? (
              <Admin
                {...{
                  id,
                  info,
                  detail,
                  refresh,
                  act,
                  run,
                  home,
                  busy,
                  MapView,
                }}
              />
            ) : detail.nodes.length ? (
              <Navigate key={id} {...{ id, info, detail, act, busy }} />
            ) : (
              <p>No places yet. Open Manage map to get started.</p>
            )}
          </>
        )}
      </main>
      {dialog(
        login,
        "Admin sign in",
        <>
          <label>
            Username
            <input name="username" autoComplete="username" required />
          </label>
          <label>
            Password
            <input
              type="password"
              name="password"
              required
              autoComplete="current-password"
            />
          </label>
        </>,
        async (data) => {
          await api("login", data);
          await refresh();
        },
        "Sign in",
      )}
      {dialog(
        create,
        "New building",
        <>
          <label>
            Building name
            <input name="name" required />
          </label>
          <label>
            Building type
            <input
              name="building_type"
              defaultValue="College / University"
              required
            />
          </label>
        </>,
        async (data) => {
          let b = await api("admin/buildings", data);
          await open(b.environment_id);
          editing(true);
        },
        "Create building",
      )}
    </>
  );
}

function MapView({
  id,
  detail,
  floor,
  setFloor,
  path = [],
  pos,
  heading,
  onPick,
  onMove,
}) {
  const [three, toggle] = state(false),
    [zoom, Z] = state(1),
    [pan, P] = state([0, 0]),
    drag = useRef();
  const all = detail.nodes,
    ns = all.filter((n) => n.floor === floor && n.x != null && n.y != null);
  const floors = [
    ...new Set([
      ...all.map((n) => n.floor),
      ...detail.maps.map((m) => m.floor),
    ]),
  ];
  const span = (k) => {
    const v = ns.map((n) => n[k]);
    return ns.length ? [Math.min(...v), Math.max(...v)] : [0, 1];
  };
  const [x, x2] = span("x"),
    [y, y2] = span("y"),
    s = Math.min(470 / (x2 - x || 1), 275 / (y2 - y || 1));
  const point = (a, b) => [
    330 + (a - (x + x2) / 2) * s,
    210 - (b - (y + y2) / 2) * s,
  ];
  const pts = Object.fromEntries(
    ns.map((n) => [n.location_id, point(n.x, n.y)]),
  );
  const reset = () => {
    P([0, 0]);
    Z(1);
  };
  const segment = (a, b, cls, key) =>
    pts[a] &&
    pts[b] && (
      <line
        className={cls}
        key={key}
        x1={pts[a][0]}
        y1={pts[a][1]}
        x2={pts[b][0]}
        y2={pts[b][1]}
      />
    );
  const xy = (e) =>
    new DOMPoint(e.clientX, e.clientY).matrixTransform(
      e.currentTarget.getScreenCTM().inverse(),
    );
  return (
    <section className="map">
      <div className="row between toolbar">
        <label className="row">
          <Layers />
          <select
            aria-label="Floor"
            value={floor}
            onChange={(e) => {
              setFloor(e.target.value);
              reset();
            }}
          >
            {floors.map((f) => (
              <option key={f}>{f}</option>
            ))}
          </select>
        </label>
        <div className="row">
          <button className="light" onClick={() => toggle(!three)}>
            {three ? "2D map" : "3D view"}
          </button>
        </div>
      </div>
      {three ? (
        <iframe
          title="3D map"
          sandbox="allow-scripts"
          src={
            "/api/buildings/" +
            id +
            "/scene?" +
            query({
              floor,
              path: path.join(","),
              ...(pos ? { x: pos[0], y: pos[1], heading: heading || 0 } : {}),
            })
          }
        />
      ) : (
        <>
          <svg
            className="diagram"
            viewBox={[
              330 - 330 / zoom + pan[0],
              210 - 210 / zoom + pan[1],
              660 / zoom,
              420 / zoom,
            ].join(" ")}
            onPointerDown={(e) => {
              e.currentTarget.setPointerCapture(e.pointerId);
              drag.current = {
                p: xy(e),
                id: e.target.closest("g")?.dataset.id,
                start: pan,
              };
            }}
            onPointerMove={(e) => {
              let d = drag.current;
              if (!d || d.id) return;
              let p = xy(e);
              P([pan[0] + d.p.x - p.x, pan[1] + d.p.y - p.y]);
            }}
            onPointerCancel={() => (drag.current = null)}
            onPointerUp={(e) => {
              let d = drag.current;
              drag.current = null;
              if (!d?.id) return;
              let p = xy(e);
              if (onMove && Math.hypot(p.x - d.p.x, p.y - d.p.y) > 6)
                onMove(
                  d.id,
                  +((p.x - 330) / s + (x + x2) / 2).toFixed(3),
                  +((210 - p.y) / s + (y + y2) / 2).toFixed(3),
                );
              else onPick?.(d.id);
            }}
          >
            {detail.edges.map((e) =>
              segment(
                e.source_id,
                e.target_id,
                e.disabled ? "closed" : e.confirmed ? "edge" : "draft",
                e.connection_id,
              ),
            )}
            {path.slice(1).map((b, i) => segment(path[i], b, "route", i))}
            {ns.map((n) => {
              let k = n.location_id,
                [cx, cy] = pts[k];
              return (
                <g
                  data-id={k}
                  key={k}
                  transform={"translate(" + cx + " " + cy + ")"}
                >
                  <title>{n.name}</title>
                  <circle
                    r="11"
                    fill={
                      path.at(-1) === k
                        ? "#f7663f"
                        : path.includes(k)
                          ? "#006951"
                          : n.confirmed
                            ? "#294856"
                            : "#c28416"
                    }
                    stroke="white"
                    strokeWidth="4"
                  />
                  <text y="-20" textAnchor="middle">
                    {n.name.length > 19 ? n.name.slice(0, 16) + "…" : n.name}
                  </text>
                </g>
              );
            })}
            {pos && (
              <g
                style={{ pointerEvents: "none" }}
                transform={"translate(" + point(...pos).join(" ") + ")"}
              >
                <circle r="20" fill="#3474fe33" />
                <circle r="9" fill="#3474fe" stroke="white" strokeWidth="3" />
                {heading != null && (
                  <path
                    transform={"rotate(" + -heading + ")"}
                    fill="#3474fe"
                    d="M12 -6L23 0L12 6Z"
                  />
                )}
              </g>
            )}
          </svg>
          <div className="row between toolbar">
            <small>
              {ns.length} places ·{" "}
              {detail.calibrated ? "Metres" : "Relative scale"}
            </small>
            <div className="row">
              {[
                [Minus, () => Z(Math.max(0.5, zoom / 1.4)), "Zoom out"],
                [Maximize, reset, "Reset map"],
                [Plus, () => Z(Math.min(15, zoom * 1.4)), "Zoom in"],
              ].map(([Icon, fn, title]) => (
                <button
                  className="light square"
                  key={title}
                  aria-label={title}
                  onClick={fn}
                >
                  <Icon />
                </button>
              ))}
            </div>
          </div>
        </>
      )}
    </section>
  );
}

function Navigate({ id, info, detail, act, busy }) {
  const [a, b] = detail.nodes,
    [start, S] = state(a.location_id),
    [end, E] = state((b || a).location_id),
    [floor, F] = state(a.floor),
    [plan, R] = state(null),
    [live, L] = state(false),
    [hit, H] = state(null),
    [voice, V] = state(false),
    [accessible, A] = state(false),
    [stairs, T] = state(false),
    [avoid, B] = state([]),
    [algorithm, G] = state("A*");
  const nodes = Object.fromEntries(detail.nodes.map((n) => [n.location_id, n]));
  function clear() {
    R(null);
    L(false);
    H(null);
    window.speechSynthesis?.cancel();
  }
  const find = (nearest) =>
    act(async () => {
      clear();
      const r = await api("buildings/" + id + "/route", {
        start,
        end,
        nearest,
        accessible,
        stairs,
        algorithm,
        avoid,
      });
      E(r.route.at(-1));
      F(nodes[start].floor);
      R(r);
    });
  const select = (name, key, change, Icon) => (
    <label>
      {name}
      <div className="row">
        <Icon />
        <select
          value={key}
          onChange={(e) => {
            clear();
            change(e.target.value);
            if (change === S) F(nodes[e.target.value].floor);
          }}
        >
          {detail.nodes.map((n) => (
            <option key={n.location_id} value={n.location_id}>
              {label(n)}
            </option>
          ))}
        </select>
      </div>
    </label>
  );
  const path = hit?.route || plan?.route || [];
  return (
    <div className="layout">
      <aside>
        <section className="card">
          <h3>
            <Route />
            Plan a route
          </h3>
          {select("From", start, S, LocateFixed)}
          <button
            className="link swap"
            onClick={() => {
              clear();
              S(end);
              E(start);
              F(nodes[end].floor);
            }}
          >
            <ArrowDownUp />
            Swap
          </button>
          {select("To", end, E, MapPin)}
          <div className="row">
            {["exit", "elevator", "restroom"].map((k) => (
              <button key={k} className="chip" onClick={find(k)}>
                Nearest {k}
              </button>
            ))}
          </div>
          <details>
            <summary>Route preferences</summary>
            <label>
              <input
                type="checkbox"
                checked={accessible}
                onChange={() => {
                  clear();
                  A(!accessible);
                }}
              />
              Accessible only
            </label>
            <label>
              <input
                type="checkbox"
                checked={stairs}
                onChange={() => {
                  clear();
                  T(!stairs);
                }}
              />
              Avoid stairs
            </label>
            <label>
              Algorithm
              <select
                value={algorithm}
                onChange={(e) => {
                  clear();
                  G(e.target.value);
                }}
              >
                <option>A*</option>
                <option>Dijkstra</option>
              </select>
            </label>
          </details>
          <button className="wide" disabled={busy} onClick={find("")}>
            <Route />
            Get directions
          </button>
          <button
            className="wide light"
            onClick={() => {
              L(!live);
              H(null);
            }}
          >
            <Camera />
            {live ? "Stop camera" : "Navigate with camera"}
          </button>
          {avoid.length > 0 && (
            <button
              className="link"
              onClick={() => {
                clear();
                B([]);
              }}
            >
              Reset avoided paths
            </button>
          )}
        </section>
        {plan && (
          <section className="card">
            <h3>
              <Footprints />
              {plan.total_distance} {detail.calibrated ? "m" : "units"}
            </h3>
            <p>
              {detail.calibrated
                ? plan.eta_text + " · " + plan.steps_text
                : "Distances are uncalibrated."}
            </p>
            <ol>
              {plan.directions.map((d, i) => (
                <li key={i}>{d}</li>
              ))}
            </ol>
            {plan.route.length > 1 && (
              <button
                className="light"
                onClick={act(async () => {
                  let [u, v] = path.length > 1 ? path : plan.route;
                  const skip = [...avoid, [u, v], [v, u]];
                  clear();
                  B(skip);
                  S(u);
                  R(
                    await api("buildings/" + id + "/route", {
                      start: u,
                      end,
                      accessible,
                      stairs,
                      algorithm,
                      avoid: skip,
                    }),
                  );
                })}
              >
                Avoid next connection
              </button>
            )}
            {plan.alternatives?.map((p, i) => (
              <details key={i}>
                <summary>
                  Alternative {i + 1} · {p.total_distance}{" "}
                  {detail.calibrated ? "m" : "units"}
                </summary>
                {p.route_names.join(" → ")}
              </details>
            ))}
          </section>
        )}
      </aside>
      <div className="stack">
        {live && (
          <section className="card">
            <div className="row between">
              <h3>Live guidance</h3>
              <button
                className="light"
                onClick={() => {
                  V(!voice);
                  window.speechSynthesis?.cancel();
                }}
              >
                {voice ? <Volume2 /> : <VolumeX />}Voice {voice ? "on" : "off"}
              </button>
            </div>
            <Live
              key={floor}
              {...{ id, info, detail, voice, hit, H, nodes }}
              settings={{
                start: plan ? start : "",
                floor,
                end,
                accessible,
                stairs,
                avoid,
              }}
              setStart={(k) => {
                clear();
                S(k);
                F(nodes[k].floor);
              }}
            />
          </section>
        )}
        <MapView
          {...{ id, detail, floor, path }}
          setFloor={(x) => {
            H(null);
            F(x);
          }}
          pos={hit?.position}
          heading={hit?.heading}
          onPick={(k) => {
            clear();
            E(k);
          }}
        />
        <small>
          Tap a place to choose your destination. Drag to pan. Check
          surroundings as you walk.
        </small>
      </div>
    </div>
  );
}
createRoot(document.getElementById("root")).render(<App />);
