import React, { useRef, useEffect, useState } from "react";
import { api, upload } from "./api";
import { ArrowUp, Pause, Play, SwitchCamera, ScanLine } from "lucide-react";

export default function Live({
  id,
  info,
  voice,
  settings,
  hit,
  H,
  nodes,
  setStart,
}) {
  const video = useRef(),
    [paused, P] = useState(false),
    [front, F] = useState(false),
    [camera, C] = useState(""),
    [error, E] = useState(""),
    [nonce, R] = useState(0),
    [sensors, S] = useState(false),
    [stride, D] = useState(0.7),
    [clip, V] = useState(null);
  const motion = useRef({ steps: 0, compass: null }),
    last = useRef(""),
    latest = useRef();
  const input = { ...settings, camera, stride };
  latest.current = input;
  const signature = JSON.stringify(input);
  useEffect(() => {
    if (!sensors) return;
    let prev = 0,
      armed = true;
    function move(e) {
      const a = e.accelerationIncludingGravity;
      if (!a) return;
      const strength = Math.hypot(a.x, a.y, a.z) - 9.81;
      if (strength < 0.4) armed = true;
      if (armed && strength > 1.5 && performance.now() - prev > 320) {
        armed = false;
        prev = performance.now();
        motion.current.steps = Math.min(8, motion.current.steps + 1);
      }
    }
    function rotate(e) {
      motion.current.compass =
        e.webkitCompassHeading ?? (e.alpha != null ? 360 - e.alpha : null);
    }
    window.addEventListener("devicemotion", move);
    window.addEventListener("deviceorientation", rotate);
    return () => {
      window.removeEventListener("devicemotion", move);
      window.removeEventListener("deviceorientation", rotate);
      motion.current = { steps: 0, compass: null };
    };
  }, [sensors]);
  async function enable() {
    try {
      if (sensors) return S(false);
      if (!window.DeviceMotionEvent || !window.DeviceOrientationEvent)
        throw Error("Motion sensors unavailable on this device.");
      const responses = await Promise.all(
        [window.DeviceMotionEvent, window.DeviceOrientationEvent].map(
          (k) => k.requestPermission?.() || "granted",
        ),
      );
      if (responses.includes("denied"))
        throw Error("Motion permission denied.");
      S(true);
      E("");
    } catch (e) {
      E(e.message);
    }
  }
  useEffect(() => {
    const v = video.current,
      controller = new AbortController(),
      c = document.createElement("canvas"),
      ctx = c.getContext("2d");
    let done = false,
      stream,
      timer,
      expire,
      url;
    const token =
      crypto.randomUUID?.() ||
      Array.from(crypto.getRandomValues(new Uint32Array(4))).join("-");
    H(null);
    E("");
    last.current = "";
    motion.current.steps = 0;
    if (paused) return;
    const stop = () => stream?.getTracks().forEach((t) => t.stop());
    const hide = () => {
      if (document.hidden) {
        stop();
        P(true);
      }
    };
    document.addEventListener("visibilitychange", hide);
    async function frame() {
      if (done) return;
      try {
        if (v.readyState < 2 || !v.videoWidth || v.paused) return;
        const scale = Math.min(1, 800 / Math.max(v.videoWidth, v.videoHeight));
        c.width = v.videoWidth * scale;
        c.height = v.videoHeight * scale;
        ctx.drawImage(v, 0, 0, c.width, c.height);
        const blob = await new Promise((resolve) =>
          c.toBlob(resolve, "image/jpeg", 0.85),
        );
        if (!blob || done) return;
        const data = new FormData();
        data.append("file", blob, "frame.jpg");
        data.append(
          "settings",
          JSON.stringify({
            ...latest.current,
            stream: token,
            ...motion.current,
          }),
        );
        motion.current.steps = 0;
        const result = await api(
          "buildings/" + id + "/frame",
          data,
          "POST",
          controller.signal,
        );
        if (done) return;
        H(result);
        E("");
        clearTimeout(expire);
        expire = setTimeout(() => {
          H(null);
          E("No recent camera fix. Hold still and rescan.");
          window.speechSynthesis?.cancel();
        }, 3500);
      } catch (e) {
        if (!done) {
          E(e.message);
          H(null);
        }
      } finally {
        if (!done) timer = setTimeout(frame, 180);
      }
    }
    async function start() {
      try {
        if (clip) {
          url = URL.createObjectURL(clip);
          v.src = url;
        } else {
          if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia)
            throw Error(
              "Camera access needs HTTPS or localhost. You can upload a photo instead.",
            );
          stream = await navigator.mediaDevices.getUserMedia({
            audio: false,
            video: {
              facingMode: { ideal: front ? "user" : "environment" },
              width: { ideal: 1280 },
              height: { ideal: 720 },
            },
          });
          if (done) {
            stop();
            return;
          }
          v.srcObject = stream;
          stream.getVideoTracks()[0].onended = () => {
            if (!done) P(true);
          };
        }
        await v.play();
        if (!done) frame();
      } catch (e) {
        stop();
        if (!done)
          E(
            {
              NotAllowedError:
                "Camera permission denied. Allow camera in browser settings and retry.",
              NotFoundError:
                "No camera found. Connect a camera or upload a photo.",
              NotReadableError:
                "Camera busy. Close other camera apps and retry.",
            }[e.name] || e.message,
          );
      }
    }
    start();
    return () => {
      done = true;
      clearTimeout(timer);
      clearTimeout(expire);
      controller.abort();
      stop();
      v.pause();
      v.srcObject = null;
      v.removeAttribute("src");
      if (url) URL.revokeObjectURL(url);
      document.removeEventListener("visibilitychange", hide);
      window.speechSynthesis?.cancel();
    };
  }, [paused, front, signature, nonce, id, clip]);
  const cue =
    hit?.severity === "danger"
      ? "Stop. Check for obstacles."
      : hit?.severity === "warning"
        ? "Caution. Possible obstacle."
        : hit?.instruction;
  useEffect(() => {
    if (!voice || !cue || !window.speechSynthesis) {
      window.speechSynthesis?.cancel();
      return;
    }
    const key = cue.replace(/[0-9.]+/g, "");
    if (key !== last.current) {
      last.current = key;
      window.speechSynthesis.cancel();
      window.speechSynthesis.speak(new SpeechSynthesisUtterance(cue));
    }
  }, [voice, cue]);
  const detected = hit?.node && nodes[hit.node];
  return (
    <>
      <label>
        Navigation camera profile
        <select value={camera} onChange={(e) => C(e.target.value)}>
          <option value="">Mapping camera settings</option>
          {info.cameras.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
      </label>
      <div className="feed" hidden={paused}>
        <video ref={video} muted playsInline onEnded={() => P(true)} />
        {hit?.boxes?.map(({ label, rect: [x, y, r, b] }, i) => (
          <span
            className="box"
            key={i}
            style={{
              left: 100 * x + "%",
              top: 100 * y + "%",
              width: 100 * (r - x) + "%",
              height: 100 * (b - y) + "%",
            }}
          >
            {label}
          </span>
        ))}
        {hit?.error != null &&
          hit.status === "on_route" &&
          hit.severity !== "danger" && (
            <ArrowUp
              className="arrow"
              style={{ transform: "rotate(" + -hit.error + "deg)" }}
            />
          )}
      </div>
      <div className="row">
        <button className="light" onClick={() => P(!paused)}>
          {paused ? <Play /> : <Pause />}
          {paused ? "Resume" : "Pause"}
        </button>
        <button
          className="light"
          onClick={() => {
            V(null);
            P(false);
            F(!front);
          }}
        >
          <SwitchCamera />
          Flip
        </button>
        <button
          className="light"
          onClick={() => {
            P(false);
            V(null);
            R(nonce + 1);
          }}
        >
          <ScanLine />
          Retry
        </button>
      </div>
      {error && (
        <p className="warning" role="alert">
          {error}
        </p>
      )}
      <strong aria-live="polite">
        {cue || (paused ? "Paused" : "Looking for a visual anchor…")}
      </strong>
      {hit && (
        <>
          <p>
            {detected?.name} · {hit.mode} · {Math.round(hit.confidence * 100)}%{" "}
            {hit.remaining} {hit.eta}
          </p>
          {detected && (
            <button onClick={() => setStart(hit.node)}>
              Use as starting point
            </button>
          )}
        </>
      )}
      <small>
        {info.detector} ·{" "}
        {hit?.severity === "clear"
          ? "No visible obstruction detected"
          : hit?.severity === "warning" || hit?.severity === "danger"
            ? "Check surroundings"
            : "Path unverified"}
        . Camera frames go to this server. Check your surroundings
        independently.
      </small>
      <details>
        <summary>Motion sensors and file input</summary>
        <button className="light" onClick={enable}>
          {sensors ? "Disable motion" : "Enable motion"}
        </button>
        <label>
          Stride (m)
          <input
            type="number"
            min=".3"
            max="1.3"
            step=".05"
            value={stride}
            onChange={(e) => D(Number(e.target.value))}
          />
        </label>
        <label>
          Camera photo
          <input
            type="file"
            accept="image/*"
            onChange={async (e) => {
              const file = e.target.files[0];
              if (!file) return;
              P(true);
              const data = upload(file);
              data.append(
                "settings",
                JSON.stringify({ ...input, stream: "photo-" + Date.now() }),
              );
              try {
                H(await api("buildings/" + id + "/frame", data));
              } catch (e) {
                E(e.message);
              }
            }}
          />
        </label>
        <label>
          Play a recorded walk
          <input
            type="file"
            accept="video/*"
            onChange={(e) => {
              V(e.target.files[0]);
              P(false);
            }}
          />
        </label>
      </details>
    </>
  );
}
