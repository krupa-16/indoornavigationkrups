# Wayline · GPS-free indoor navigation

React, Vite and FastAPI on one origin. SQLite stores building graphs and review state. PyCOLMAP reconstructs walkthroughs offline. Live guidance uses ORB, PnP, explicit QR anchors and optional visual models. Visitors can also follow a manual route. No GPS permission is requested.

**Field validation pending.** Use for supervised trials only. Do not depend on these instructions for obstacle clearance, accessibility or emergency evacuation. A route can be wrong even with a high match score.

## Local setup

Use Python 3.12 (64 bit), Node 24 with npm and Git. Run from the project root. Back up an existing data directory before changing versions. Never commit credentials or building recordings.

Windows PowerShell:

```powershell
git clone -b react-fastapi https://github.com/krupa-16/indoornavigation-cv.git
cd indoornavigation-cv
py -3.12 -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install --upgrade pip
python -m pip install -r requirements.txt
npm.cmd --prefix web ci
npm.cmd --prefix web run build
$env:INDNAV_ADMIN_PASSWORD = Read-Host "First admin password" -MaskInput
python -m uvicorn app:app --port 8000
```

Use PowerShell 7 for MaskInput. For Windows PowerShell 5 use the following instead of that password line.

```powershell
$env:INDNAV_ADMIN_PASSWORD = (Get-Credential -UserName admin -Message "First admin password").GetNetworkCredential().Password
```

Linux or macOS with Bash:

```bash
git clone -b react-fastapi https://github.com/krupa-16/indoornavigation-cv.git
cd indoornavigation-cv
python3.12 -m venv .venv
source .venv/bin/activate
python -m pip install -U pip
python -m pip install -r requirements.txt
npm --prefix web ci
npm --prefix web run build
read -rs -p "First admin password: " INDNAV_ADMIN_PASSWORD
export INDNAV_ADMIN_PASSWORD
python -m uvicorn app:app --port 8000
```

Open http://127.0.0.1:8000 and check /api/health. Build before starting FastAPI, restart after rebuilding. During development run npm --prefix web run dev in a second terminal for Vite with an API proxy. No Streamlit server is needed.

On an empty database, set a unique password of at least 12 characters. The username defaults to admin. INDNAV_ADMIN_USER changes the initial username. Existing databases retain their users. Setting the variable again does not reset accounts. Remove the bootstrap secret after initialization. If your old DB contains no admin but has users, restore a backup to an isolated instance with a new database and import the map ZIP. Sessions expire after eight hours or server restart.

## Build and verify a map

1. Select Admin, sign in and create a building. New maps are private drafts. Visitors have read-only access to published buildings without accounts.
2. For manual maps add an Entrance / Exit, then named places with distinct X and Y positions (positive Y points up). Save each connection with distance in the same units. Specify stairs, elevators or ramps for floor changes. Manual graphs display relative units. Select a place to attach one or more well-lit reference photos or a unique QR payload. Print the exact payload on a QR sign at that location.
3. For reconstruction, use Mapping. Prefer a calibrated camera. Upload 5–20 photos of a checkerboard with 9 by 6 inner corners at varied angles and enter the square side in metres. Record a short, steady, overlapping video per floor, including junctions and doorways. Avoid changing zoom, orientation or lenses. Return to the starting corridor if possible.
4. Upload a video up to 500 MB under a new floor name. Keep Mapping open for job progress. The mapper samples up to 180 views. Long or repetitive walks can lose overlap. Re-record if coverage is poor. Automatic results are suggestions. Check disconnected segments, closed paths, shortcuts, duplicate rooms and OCR labels against the actual building.
5. For metric distances, include a measured ArUco 4x4 dictionary 50 marker in multiple views or calibrate using two known places on the same map. Verify a separate measured distance. Check scale on every floor. Avoid mixing manual and reconstructed coordinate systems. Calibrate before adding manual links.
6. In Places and Connections review and confirm every item. Update distances after dragging nodes. In Review check actual accessibility, floor changes and route safety in both directions before publishing. Unpublish to edit. Export ZIP for map transfer or JSON for graph only. ZIP does not replace a full data volume backup. Only restore trusted archives. Keep a separate copy of original videos, credentials and camera profiles.
7. As visitor, choose a building, start and destination. Get directions offers A*, Dijkstra, nearest facilities and accessible routes. Select the floor being viewed. Use Avoid next connection for a closure. Change floors manually at transitions.
8. Navigate with camera sends compressed frames to this server, one request at a time. Select a matching camera profile. Point at textured features, room signs or QR anchors. Pause, flip, stop or use file input. Enable voice and motion if supported. Motion can bridge short gaps after a metric pose fix. The arrow shows a heading cue, not a physically anchored AR projection. Stop and verify your position if tracking is lost.

## Phones and deployment

Camera permissions require localhost or a trusted HTTPS origin. A phone's localhost refers to the phone. For a temporary LAN trial on a private network, run python scripts/start_mobile_https.py --port 8000 in the activated environment instead of the regular server. Allow the port only on the private network. Use the displayed URL and install/trust the test certificate only on controlled devices. Some phones require a trusted CA. Prefer a real domain with TLS. Grant camera access in site settings and retry. For denied or unavailable sensors, use visual cues. Do not expose a development server publicly.

For Docker copy .env.example to .env, set the initial password, INDNAV_HOSTS=localhost,127.0.0.1,your.actual.domain and INDNAV_HTTPS=1 when serving via HTTPS. Local Python does not load .env automatically. Replace the domain with the actual hostname.

```bash
docker build -t wayline .
docker run -d --name wayline --restart unless-stopped --env-file .env -p 127.0.0.1:8000:8000 -v wayline-data:/app/data wayline
```

Use one worker and one replica. Sessions, job state and short-lived tracking caches are in memory. Persist /app/data with write access for UID 10001. Use the same mount path on restore. Back up the entire volume while stopped. A TLS reverse proxy such as Caddy can use this Caddyfile after DNS points to the host.

```caddyfile
your.actual.domain {
    request_body {
        max_size 501MB
    }
    reverse_proxy 127.0.0.1:8000
}
```

Restrict network access to approved users, rate-limit inference at the proxy, monitor memory and disk, and obtain permission to process indoor footage. Public buildings expose floor layouts. Uploaded walkthroughs and reference photos persist. Live frames are processed in memory. Do not log request bodies. Test backup recovery, authentication, resource limits and TLS before broader access.

## Optional inference

The default OpenCV HOG detector looks for pedestrians only. No detection means unknown. For more classes install requirements-vision.txt in the active environment or build Docker with --build-arg VISION=1. Supply a trusted local Ultralytics weights file using INDNAV_YOLO, for example /app/models/yolo11n.pt mounted into the container. INDNAV_SEGMENT=1 and INDNAV_DEPTH=1 enable SegFormer and relative depth alongside YOLO. INDNAV_OCR=1 enables live EasyOCR. Select OCR separately during mapping. Preload model caches with network access and allow writable model directories. Verify GPU/CPU compatibility and model licenses. Optional models require separate device validation. Depth is relative. Obstacle warnings do not automatically change building edges.

## Tests and field acceptance

```bash
python -m pip install -r requirements-dev.txt
python -m unittest discover -s tests -v
python -m playwright install chromium
python scripts/browser_smoke.py
python scripts/mapping_smoke.py
```

The browser smoke test uses an isolated database, a canvas media stream, simulated denial and phone/desktop layouts. The mapping smoke test creates synthetic parallax video and checks reconstruction, restore and localization. Set INDNAV_SAMPLE_VIDEO to a real walkthrough path to enable the skipped integration test. Run python scripts/benchmark_localization.py --env-id ID --map-id ID --manifest heldout.json using the manifest format in that script. Use independently recorded frames, outside-map negatives and ground-truth positions. Record false matches, median and worst-case position errors, wrong floor events, premature arrivals, recovery time and latency. Repeat with different phones, light levels and similar corridors. Validate actual permission prompts, sensor orientation and voice on Android Chrome and iOS Safari. Passing synthetic tests cannot certify field accuracy.
