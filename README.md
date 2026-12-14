# FormCoach

A browser-based workout coach that uses your device's camera to watch your form, count reps, and separate **quality reps** from sloppy ones, with live on-screen and spoken cues.

All pose detection runs on the device with MediaPipe Pose Landmarker. No video leaves the phone.

## Exercises and what it checks

| Exercise | Best camera angle | Rep driven by | Form checks |
|---|---|---|---|
| Squat | Side-on | Knee angle (165° → 95°) | Depth, chest up (torso lean > 50°), knees caving (front view only), tempo |
| Push-up | Side-on, floor level | Elbow angle (155° → 90°) | Depth, hips sagging / piking (shoulder–hip–ankle line < 160°), tempo |
| Bicep curl | Side-on | Elbow angle (150° → 55°) | Full curl, elbow drift (> 30° from torso), body swing (> 15°), full extension between reps |
| Shoulder press | Facing camera | Avg. elbow angle (90° → 160°) | Lockout, leaning back (> 15°), uneven arms |
| Lunge | Side-on | Front knee angle (165° → 100°) | Depth, torso upright (> 25° lean) |

Every exercise also flags reps that are **too fast** (under 1 s) and reps that **don't return to the start** before the next one.

A rep counts as a **quality rep** only if it has no faults. A fault must persist for several frames to count, so a single noisy frame won't mark a rep as bad.

## Running it

Browsers only allow camera access on `https://` or `localhost`.

**On a laptop:**

```bash
cd formcoach
python3 -m http.server 8080     # or: npm start
# open http://localhost:8080
```

**On a phone:** host the folder on any static HTTPS host, for example:
- **Netlify Drop:** drag the `formcoach` folder onto app.netlify.com/drop
- **GitHub Pages:** push the folder to a repo and enable Pages
- **Vercel / Cloudflare Pages:** deploy it as a static site

Then open the URL on your phone and use "Add to Home Screen" to launch it like an app.

**Analyse a video** works without a camera. Upload a recording of a set and it is scored the same way.

## Tips for accurate tracking

- Get your whole body in frame, and stand 2–3 m from the camera for squats and lunges.
- Follow the setup tip for each exercise. Side-on views measure joint angles most reliably.
- Use good lighting and avoid baggy clothes that hide your knees and elbows.

## Project layout

```
index.html        UI shell
styles.css        styling
app.js            camera, pose model loop, overlay drawing, voice cues, set history
engine.js         pure rep-counting + form-check logic (no DOM)
test/             Node unit tests for engine.js using synthetic skeletons
vendor/           MediaPipe Tasks Vision 0.10.14 (JS + WASM), bundled locally
models/           pose_landmarker_lite.task model
```

Run the tests with `npm test` (Node 18+).

### Adding an exercise

Add an entry to `EXERCISES` in `engine.js`:
- `measure(lm)` returns the driving joint angle.
- `rest` and `peak` set the range of motion.
- `checks` are functions that return `{ fault, joints }` when form breaks.

Then add the cue text to `FAULTS`.

## Limits

- The thresholds are general guidance, not a substitute for a coach or physio, and they may need tuning for your body and mobility.
- It tracks one person at a time.
- The lite model favours speed. For more precision on fast devices, swap in `pose_landmarker_full.task`.
