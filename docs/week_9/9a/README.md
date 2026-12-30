# Activity 9A audio and timing data

Five continuous excerpts from the AMI Meeting Corpus (manual annotations v1.6.2) are used in `9A_turn_taking_trps.html`. The original meeting headset mixes are ES2003b and IS1005c. Source ranges, target speakers, and changes are credited in the page's source card. The audio files are 16 kHz mono WAV with per-excerpt gain and a 20 ms edge fade. Each excerpt ends before the next speaker's annotated word onset.

`data.js` holds the shifted manual word boundaries, a 96-bin amplitude display, the annotated final word ending and the original next-speaker onset. The annotated word boundaries are approximate, particularly around disfluencies. The last word ending is an analysis reference, not the only possible TRP. Student clicks are judgments in a browser, not measured speech onsets; their offsets must not be called gaps or overlaps.

Independent practice does not upload student choices. Classroom listening uses the existing 7A service and shared clock, with separately namespaced TRP recordings and sessions. Individual results and locally imported group files use browser storage; the JSON export allows teachers to combine up to 60 anonymous participants on one computer. The optional group import has automated validation tests, but its native file-picker interaction still needs a manual browser check.

Before classroom release, listen to all five excerpts for clarity, prosodic cues, and accidental next-speaker leakage. Review the cuts and the AMI transcript, especially excerpt 4's fragmented words. If a clip is replaced, change the data version in `core.js` so old imports are rejected.


## Teacher-led listening

1. Open `9A_turn_taking_trps.html`, scroll past the lesson and listening options, and expand **Lead a class as a teacher**. Sign in with the GitHub account your course team approved. The direct `?mode=teacher` link opens this section below the lesson. A teacher already signed in can go straight to the controls. Choose an excerpt and select **Prepare recording**. Share the **Student link for all recordings** once. It contains only the room code. Old links containing `&session=` stay pinned to their original recording.
2. Wait for the joined count, then start playback through classroom speakers. Students use the same tab throughout the activity. A click, Space or Enter on the button records one choice per browser per recording. Students see no progress bar, waveform or automatic transcript. Opening the optional transcript is recorded separately for each recording.
3. Let the response window close, then check the submission count and share the comparison. A browser with no choice submits a zero-choice record. Use **Download classroom CSV** for this recording. Use **Choose the current classroom or an earlier recording** to review and export an earlier round. Return to **Current classroom** to prepare the next excerpt.
4. Select another excerpt and choose **Prepare next recording**. The previous comparison is cleared and students join the next session automatically without changing URLs. Each session has its own clip, clock anchors, transcript flag, participant numbering, release flag and results. Replaying an excerpt as a new session produces a new comparison. The existing limits are 20 sessions per collection and 60 browsers per session.

The suggested extra response time is **2,000 ms**, pending instructor confirmation. The teacher can choose 0–10,000 whole milliseconds before preparing each recording. The interval starts at the teacher’s audio-ended clock sample. A 6.770-second recording with a 6.720-second annotated turn ending and a response at 7.546 seconds yields a +0.826-second offset. CSV exports retain the actual audio-relative seconds and signed offset. Plots include delayed responses, with a text count table in 0.25-second bins. Clicks include human and device latency.

A student who loses connectivity should keep the tab open or reopen the same link in the same browser. Pending choices retry against their original sessions even if the teacher already switched. Teachers can reopen a previous comparison and download an updated CSV after late sync. Cancelling a recording excludes its choices. Storage restrictions, clearing browser data, or changing devices may prevent local recovery.

Opening the catalog page alone does not join a classroom. Students should use the shared link for their room. A browser without Web Locks can view the classroom but cannot submit choices. Open the link over HTTPS in a browser that supports Web Locks.

Independent practice at `?mode=practice` uses local playback. A choice is possible only during playback. Students can replay an excerpt if they missed it. Replaying preserves an existing choice. The waveform and transcript appear after playback. To combine downloaded JSON files locally, expand **Lead a class as a teacher** below the activity and then choose **Combine independent practice files (JSON)**. This opens `?mode=practice&view=teacher#practice-tools` without a classroom sign-in.

Excerpt 2 already contains multiple TCUs: after “that sounds like a rough idea” (around 6.42 s), the same speaker continues with a question. Its internal completion is a discussion example, not a second answer key; the final annotated turn end remains the common offset reference.

`live.js` adapts the existing Backchannel classroom frontend; the clock is loaded directly from `week_7/7a/live-clock.js`. The Worker’s recording manifest adds five TRP IDs. Existing Backchannel sessions, authorization, retention and schema are preserved. The backend enforces one TRP choice per participant per session. When a classroom returns no multi-recording flag, the teacher shares one link per excerpt. The extra response time control stays hidden. With `multiRecording: true`, the same room supports all five recordings and the teacher can set the extra response time. No new binding, migration or secret is required. Authentication returns only to one of the two fixed course pages; it never accepts an arbitrary return URL.

Offline/practice downloads remain local. Classroom records expire after 30 days. Browser keys are pseudonymous, not verified student identities. Click offsets include reaction time and uncalibrated network/device latency; neither negative nor positive offsets are measured speech overlap or gap. Marking pauses when synchronization becomes stale. Keep the page open until submission succeeds, or download pending work.


Local verification on October 9, 2026: 54 Node regression cases passed across 9A core, Backchannel/classroom and 10A services. New cases cover five distinct TRP collections, single-choice enforcement, zero-choice records, 60 synthetic participants, retry ordering, unreleased-result protection and allowlisted OAuth return. A local Worker with in-memory Durable Object stores was exercised by separate teacher/student browser contexts: real teacher audio playback, keyboard marking, submission, result release and student reload. Axe-core 4.10.3 found zero automatic WCAG 2.1 A/AA/best-practice violations in tested teacher/student, distribution and practice states. The 320 px layouts had no page overflow. This does not confirm production deployment, a real GitHub OAuth session, physical multi-device timing or full screen-reader certification.


## Verification and release

Run `node --test tests/9a-core.test.js services/backchannel-locations/tests/*` from the repository root. Regression coverage includes delayed responses across the ended event, stale clocks, immutable first choices, mixed recording lengths in one room, early-release rejection, repeated requests, separate historical results, and 7A compatibility.

Deploy the updated Worker first with the existing `services/backchannel-locations/wrangler.jsonc` and existing OAuth settings. Confirm a 9A room's authenticated live response has `multiRecording: true` before using a single link for several recordings. No binding, secret, or Durable Object migration changes are needed. Avoid switching builds during active playback. Recheck the real GitHub sign-in and callback, teacher audio and clock synchronization on separate devices, keyboard operation, narrow screens, and the released comparison. The December tests used an in-memory Worker and synthetic participants. They do not establish production deployment, real-world device latency, or full assistive-technology coverage.

## Teacher sign-in and sharing a classroom

Open [the teacher entry](https://uga-ling2150.github.io/applets/week_9/9A_turn_taking_trps.html?mode=teacher) and choose **Sign in with GitHub**. Keep that tab open. After the teacher name appears, select a clip and choose **Prepare recording** (or **Prepare next recording** after an earlier round). Use **Copy student link** and paste the link into the class chat. With multi-recording support, it contains only the room code. Check the joined count before starting. Test with a separate browser for the student. A teacher's own tab keeps its role.

If sign-in fails, read the message above the button. A blocked cookie, expired attempt or cancelled authorization requires a new sign-in. Wait 10 minutes after the classroom's own attempt limit. A GitHub configuration failure needs the service owner. If the teacher name is already visible and the room fails to load, reconnect first. The copy confirmation is next to the copy button. If the browser blocks clipboard access, copy the selected link with Command+C or Ctrl+C.

The Worker binds each pending 9A attempt to its own short-lived browser cookie. PKCE, a single-use state, an allowlisted GitHub ID and a one-time handoff are still required. Only transient profile reads may be retried once. Never replay the code exchange. The shared 7A login retains its existing cookie. Worker warnings prefixed with `classroom-auth` contain an activity, stage, status and fixed reason. Use a live tail with a message filter and inspect only the redacted warnings. Do not save or share raw callback URLs, request headers or authentication parameters.

When GitHub temporarily limits 9A sign-ins, keep the same tab open. The page
shows a local retry time and a disabled sign-in control. It uses the provider's
wait time when available. Otherwise it starts at one minute and backs off on
consecutive limits. A refresh preserves the wait in that tab. Once the link
returns, choose **Sign in with GitHub** to start a new authorization. No code
is resubmitted. The classroom's own ten-minute attempt limit is separate.
