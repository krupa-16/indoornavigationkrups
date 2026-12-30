import React, { useState, useEffect } from "react";
import { api, query, label, upload } from "./api";
import {
  MapPin,
  Video,
  Plus,
  Route,
  Download,
  Trash2,
  ShieldCheck,
} from "lucide-react";

export default function Admin({
  id,
  info,
  detail: d,
  refresh,
  act,
  home,
  busy,
  MapView,
}) {
  const [floor, F] = useState(d.nodes[0]?.floor || "Ground"),
    [node, N] = useState(""),
    [edge, E] = useState(""),
    [job, J] = useState(null),
    [tab, T] = useState("Places"),
    [note, M] = useState("");
  const base = "admin/" + id + "/",
    pub = d.env.is_published;
  const ns = Object.fromEntries(d.nodes.map((n) => [n.location_id, n]));
  const current = ns[node],
    link = d.edges.find((e) => e.connection_id === edge),
    map = d.maps.find((m) => m.floor === floor);
  const opts = d.nodes.map((n) => (
    <option value={n.location_id} key={n.location_id}>
      {label(n)}
      {!n.confirmed ? " · Review" : ""}
    </option>
  ));
  const send = async (path, data = {}, method) => {
    const result = await api(base + path, data, method);
    await refresh();
    M(result?.message || "Saved");
    return result;
  };
  const submit = (fn) => (e) => {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    act(() => fn(Object.fromEntries(form), form))();
  };
  const del = (kind, key) =>
    act(async () => {
      if (confirm("Remove this item and associated data?")) {
        await send("items/" + kind + "/" + key, undefined, "DELETE");
        N("");
        E("");
      }
    });
  const choose = (k) => {
    N(k);
    F(ns[k].floor);
    T("Places");
  };
  useEffect(() => {
    if (!job?.id) return;
    let timer,
      done = false;
    const poll = async () => {
      try {
        const j = await api("admin/jobs/" + job.id);
        if (done) return;
        if (!j) throw Error("Job expired");
        if (["completed", "failed", "cancelled"].includes(j.status)) {
          J({ ...j, id: null });
          await refresh();
        } else {
          J({ ...j, id: job.id });
          timer = setTimeout(poll, 1500);
        }
      } catch (e) {
        if (!done) J({ message: e.message });
      }
    };
    poll();
    return () => {
      done = true;
      clearTimeout(timer);
    };
  }, [job?.id]);
  function history() {
    let rows = [
      ["Time", "Event", "Status"],
      ...d.history.map((r) => [r.timestamp, r.event_type, r.status]),
    ];
    const a = document.createElement("a");
    a.href = URL.createObjectURL(
      new Blob([rows.map((r) => r.join(",")).join("\n")], { type: "text/csv" }),
    );
    a.download = "navigation.csv";
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
  return (
    <>
      <div className="row tabs">
        {["Places", "Connections", "Mapping", "Review"].map((t) => (
          <button
            className={tab === t ? "" : "light"}
            key={t}
            onClick={() => {
              T(t);
              M("");
            }}
          >
            {t}
          </button>
        ))}
      </div>
      <div className="layout admin">
        <aside>
          {note && <small role="status">{note}</small>}
          {pub && (
            <div className="card">
              Published maps are read-only. Unpublish to edit.
              <button
                className="wide"
                onClick={act(() => send("publish?value=false"))}
              >
                Unpublish
              </button>
            </div>
          )}
          {!pub && tab === "Places" && (
            <section className="card">
              <h3>
                <MapPin />
                Places
              </h3>
              <select
                aria-label="Edit place"
                value={node}
                onChange={(e) =>
                  e.target.value ? choose(e.target.value) : N("")
                }
              >
                <option value="">Add new place</option>
                {opts}
              </select>
              <form
                key={JSON.stringify(current) || floor}
                onSubmit={submit(async (data) => {
                  const n = await send("nodes?" + query({ id: node }), {
                    ...data,
                    confirmed: true,
                  });
                  choose(n.location_id);
                })}
              >
                <label>
                  Place name
                  <input name="name" required defaultValue={current?.name} />
                </label>
                <div className="pair">
                  <label>
                    Floor
                    <input
                      required
                      name="floor"
                      defaultValue={current?.floor || floor}
                    />
                  </label>
                  <label>
                    Category
                    <select
                      name="category"
                      defaultValue={
                        current?.category ||
                        (!d.nodes.length ? "Entrance / Exit" : "Room")
                      }
                    >
                      {[
                        ...new Set(
                          [
                            "Entrance / Exit",
                            "Room",
                            "Corridor",
                            "Junction",
                            "Restroom",
                            "Elevator",
                            "Stairs",
                            "Lobby / Atrium",
                            "Other",
                            current?.category,
                          ].filter(Boolean),
                        ),
                      ].map((x) => (
                        <option key={x}>{x}</option>
                      ))}
                    </select>
                  </label>
                </div>
                <div className="pair">
                  {["x", "y"].map((k) => (
                    <label key={k}>
                      {k.toUpperCase()} coordinate
                      <input
                        type="number"
                        required
                        step="any"
                        name={k}
                        defaultValue={current?.[k] ?? 0}
                      />
                    </label>
                  ))}
                </div>
                <label>
                  QR anchor text
                  <input name="qr_code" defaultValue={current?.qr_code} />
                </label>
                <button disabled={busy} className="wide">
                  {node ? "Save and confirm" : "Add place"}
                </button>
              </form>
              {node && (
                <>
                  <button className="light" onClick={() => N("")}>
                    <Plus />
                    New place
                  </button>
                  <label>
                    Reference photo
                    <input
                      type="file"
                      accept="image/*"
                      onChange={(e) => {
                        const f = e.target.files[0];
                        if (f)
                          act(() =>
                            send("photos?" + query({ id: node }), upload(f)),
                          )();
                      }}
                    />
                  </label>
                  {d.references
                    .filter((r) => r.location_id === node)
                    .map((r) => (
                      <button
                        key={r.image_id}
                        className="link"
                        onClick={del("photos", r.image_id)}
                      >
                        Remove photo {r.image_id.slice(-5)}
                      </button>
                    ))}
                  <details>
                    <summary>Merge or remove</summary>
                    <form
                      onSubmit={submit(async ({ keep }) => {
                        if (confirm("Merge into selected place?")) {
                          await send("merge?" + query({ remove: node, keep }));
                          choose(keep);
                        }
                      })}
                    >
                      <select name="keep" required>
                        {opts.filter((o) => o.key !== node)}
                      </select>
                      <button className="light">Merge duplicate</button>
                    </form>
                    <button className="danger" onClick={del("nodes", node)}>
                      Delete place
                    </button>
                  </details>
                </>
              )}
            </section>
          )}
          {!pub && tab === "Connections" && (
            <section className="card">
              <h3>
                <Route />
                Connections
              </h3>
              <select
                aria-label="Edit connection"
                value={edge}
                onChange={(e) => E(e.target.value)}
              >
                <option value="">New connection</option>
                {d.edges.map((e) => (
                  <option key={e.connection_id} value={e.connection_id}>
                    {ns[e.source_id]?.name} → {ns[e.target_id]?.name}
                    {e.disabled ? " · Closed" : ""}
                    {!e.confirmed ? " · Review" : ""}
                  </option>
                ))}
              </select>
              <form
                key={edge}
                onSubmit={submit(async (data) => {
                  let r = await send("edges", {
                    ...data,
                    accessible: !!data.accessible,
                    bidirectional: !!data.bidirectional,
                    disabled: !!data.disabled,
                  });
                  E(r.connection_id);
                })}
              >
                {["source_id", "target_id"].map((k, i) => (
                  <label key={k}>
                    {i ? "To" : "From"}
                    <select
                      name={k}
                      required
                      defaultValue={link?.[k] || d.nodes[i]?.location_id}
                    >
                      {opts}
                    </select>
                  </label>
                ))}
                <label>
                  Connection type
                  <select
                    name="connection_type"
                    defaultValue={link?.connection_type}
                  >
                    {[
                      "corridor",
                      "door",
                      "stairs",
                      "elevator",
                      "ramp",
                      "escalator",
                      "walkway",
                      "junction",
                      "hallway",
                    ].map((k) => (
                      <option key={k}>{k}</option>
                    ))}
                  </select>
                </label>
                <label>
                  Distance ({d.calibrated ? "m" : "map units"})
                  <input
                    type="number"
                    name="distance"
                    min=".001"
                    step="any"
                    required
                    defaultValue={link?.distance}
                  />
                </label>
                <label>
                  Notes
                  <input name="notes" defaultValue={link?.notes} />
                </label>
                {["accessible", "bidirectional", "disabled"].map((k) => (
                  <label key={k}>
                    <input
                      type="checkbox"
                      name={k}
                      defaultChecked={link ? !!link[k] : k !== "disabled"}
                    />
                    {k}
                  </label>
                ))}
                <button className="wide" disabled={busy || d.nodes.length < 2}>
                  Save and confirm connection
                </button>
              </form>
              {link && (
                <>
                  <button className="light" onClick={() => E("")}>
                    New connection
                  </button>
                  <button className="danger" onClick={del("edges", edge)}>
                    Remove connection
                  </button>
                </>
              )}
            </section>
          )}
          {!pub && tab === "Mapping" && (
            <>
              <section className="card">
                <h3>
                  <Video />
                  Walkthrough
                </h3>
                <form
                  onSubmit={submit(
                    async ({ file, floor, camera, ocr, marker }) => {
                      J(
                        await api(
                          base +
                            "video?" +
                            query({
                              floor,
                              camera,
                              ocr: !!ocr,
                              marker: marker || 0,
                            }),
                          upload(file),
                        ),
                      );
                      F(floor);
                    },
                  )}
                >
                  <label>
                    New floor
                    <input name="floor" required defaultValue={floor} />
                  </label>
                  <label>
                    Video · up to 500 MB
                    <input name="file" type="file" accept="video/*" required />
                  </label>
                  <label>
                    Camera
                    <select name="camera">
                      <option value="">Estimated intrinsics</option>
                      {info.cameras.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    ArUco marker side (metres, optional)
                    <input type="number" min=".001" step="any" name="marker" />
                  </label>
                  <label>
                    <input type="checkbox" name="ocr" />
                    Read room signs with OCR
                  </label>
                  <button disabled={busy || !!job?.id}>
                    Generate floor map
                  </button>
                </form>
              </section>
              <section className="card">
                <h3>Camera calibration</h3>
                <small>
                  Use 5–20 views of a checkerboard with 9 × 6 inner corners.
                </small>
                <form
                  onSubmit={submit(async ({ name, square }, form) => {
                    const files = new FormData();
                    for (const f of form.getAll("images"))
                      files.append("files", f);
                    await api("admin/camera?" + query({ name, square }), files);
                    await refresh();
                    M("Camera profile saved");
                  })}
                >
                  <label>
                    Camera name
                    <input name="name" required />
                  </label>
                  <label>
                    Square side (metres)
                    <input
                      name="square"
                      step="any"
                      type="number"
                      required
                      defaultValue=".025"
                    />
                  </label>
                  <input
                    required
                    type="file"
                    name="images"
                    multiple
                    accept="image/*"
                  />
                  <button disabled={busy}>Save profile</button>
                </form>
              </section>
              {map && (
                <section className="card">
                  <h3>Set scale · {floor}</h3>
                  <form
                    onSubmit={submit((data) =>
                      send("scale?" + query({ ...data, mid: map.map_id })),
                    )}
                  >
                    <small>
                      Select two points on this floor or leave both blank for
                      ArUco 4×4 50.
                    </small>
                    {["a", "b"].map((k) => (
                      <select key={k} name={k} aria-label={"Scale point " + k}>
                        <option value="">ArUco</option>
                        {opts}
                      </select>
                    ))}
                    <label>
                      Measured distance or marker side (m)
                      <input
                        required
                        name="metres"
                        type="number"
                        step="any"
                        min=".001"
                      />
                    </label>
                    <button disabled={busy}>Calibrate scale</button>
                  </form>
                </section>
              )}
            </>
          )}
          {(tab === "Review" || pub) && (
            <section className="card">
              <h3>
                <ShieldCheck />
                Publication
              </h3>
              <p>
                {d.nodes.length} places · {d.edges.length} connections
              </p>
              {d.issues.map((v) => (
                <p className="warning" key={v}>
                  {v}
                </p>
              ))}
              {d.maps.map((m) => (
                <p key={m.map_id}>
                  {m.floor} ·{" "}
                  {m.is_scale_calibrated ? "Calibrated" : "Relative scale"} ·{" "}
                  {m.lost_segments.length} tracking gaps ·{" "}
                  {Math.round(100 * (m.metrics.coverage ?? 0))}% estimated
                  coverage
                </p>
              ))}
              {!pub && (
                <button
                  disabled={busy || !!d.issues.length || !!job?.id}
                  onClick={act(async () => {
                    if (
                      confirm(
                        "Have you walked and verified all routes, distances and floor transitions? This publishes the map to visitors.",
                      )
                    )
                      await send("publish?value=true");
                  })}
                >
                  Publish building
                </button>
              )}
              {!pub &&
                d.signs.map((s) => (
                  <form
                    key={s.ocr_id}
                    onSubmit={submit((data) =>
                      send("sign?" + query({ ...data, id: s.ocr_id })),
                    )}
                  >
                    <input name="text" defaultValue={s.text} />
                    <select name="node" defaultValue={s.nearest_node_id}>
                      {opts}
                    </select>
                    <button>Confirm sign</button>
                  </form>
                ))}
              <div className="row">
                {["zip", "json"].map((k) => (
                  <a
                    key={k}
                    href={"/api/" + base + "backup?kind=" + k}
                    download={"building." + k}
                  >
                    <Download />
                    {k.toUpperCase()}
                  </a>
                ))}
                <button className="link" onClick={history}>
                  History CSV
                </button>
              </div>
              {!pub && (
                <button
                  className="danger"
                  onClick={act(async () => {
                    if (
                      prompt(
                        "Type the building name to permanently delete this map",
                      ) === d.env.name
                    ) {
                      await api(base + "building", undefined, "DELETE");
                      await home();
                    }
                  })}
                >
                  <Trash2 />
                  Delete building
                </button>
              )}
            </section>
          )}
        </aside>
        <div className="stack">
          {job && (
            <div className="card">
              <progress value={job.progress || 0} max="1" />
              <p>{job.message || "Starting…"}</p>
              {job.result && (
                <p>
                  {job.result.nodes_created} places generated.{" "}
                  {job.result.warnings.join(" ")}
                </p>
              )}
              {job.id && (
                <button
                  className="light"
                  onClick={act(() =>
                    api("admin/jobs/" + job.id, undefined, "DELETE"),
                  )}
                >
                  Cancel job
                </button>
              )}
            </div>
          )}
          <MapView
            id={id}
            detail={d}
            floor={floor}
            setFloor={F}
            onPick={!pub ? choose : null}
            onMove={
              !pub
                ? (k, x, y) =>
                    act(async () => {
                      const { name, category, qr_code, floor } = ns[k];
                      await send("nodes?id=" + k, {
                        name,
                        category,
                        qr_code,
                        floor,
                        x,
                        y,
                        confirmed: false,
                      });
                      choose(k);
                    })()
                : null
            }
          />
          <small>
            {pub
              ? "Unpublish to make changes."
              : "Select a place to edit it or drag to reposition. Review distances after moving. Dashed paths require review or are closed."}
          </small>
        </div>
      </div>
    </>
  );
}
