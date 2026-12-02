# Interceptor for Jira (Forge app)

**Machine evidence becomes the work order.** The [Interceptor](https://github.com/pogg-ux/interceptor-qnx) watches an industrial machine from the outside (PLC I/O, hardwired relays, safety circuits) on QNX and learns what normal looks like. When the machine drifts from normal, this Forge app opens the Jira work order by itself, with the evidence already in it:

- **What the machine showed**, in plain language: "clamp close took 589 ms; baseline 411 ms", "pump contactor coil off but main contact stays ON: welded contact"
- **What it means and what to check first**, per fault type
- **The timeline before the alert**: every PLC input/output and relay change, in order, timestamped by the Interceptor
- **One open work order per machine + fault.** Repeats become comments (with a count) instead of duplicate tickets. Once it's Done, the next occurrence opens a fresh one.

- **Machine reports** (monthly always; weekly or daily if the owner picks it on the Interceptor): one Jira issue per finished period, each reading's average against what the machine learned and the builder's range, the changes over time, and the day's self-test results.
- **Machine trends panel** on those issues: line charts of every reading as % of normal over the past reports, and faults/warnings per report.

No one has to notice the problem, open a ticket or type up what happened.

## How it fits together
```
machine ── PLC ── Interceptor (QNX) ── uplink (gateway) ──HTTPS──> Forge web trigger ──> Jira work order
                                                                       │
                                                                       └─> app storage: alert history, usage meters (for Rovo + PM)
```

## Status
| Piece | Status |
|---|---|
| Web trigger intake (token-checked, static responses) | ✅ |
| Work orders: create, no duplicates, comment on repeat, reopen after Done | ✅ tested (`npm test`) |
| Alert history + usage meter snapshots in app storage | ✅ |
| Machine reports (day/week/month) with trend history | ✅ tested (`npm test`) |
| Machine trends issue panel (UI Kit line charts) | ✅ built; to be checked on the live site |
| PM work orders from usage meters | planned |
| Confluence living I/O sheet from the Teach map | planned |
| Rovo agent: "why did the clamp fault?", find/attach contractor | planned |
| Contractor directory + opt-in notify | planned |

## Setup (once)
Requires Node.js 22 and the Forge CLI (`npm install -g @forge/cli`, then `forge login`).

1. **Jira project for work orders.** In your Jira site create a project (any template that has the **Task** type), key **`MNT`**. A different key works too; see step 5.
2. Register the app (fills in `app.id` in `manifest.yml`):
   ```
   cd ~/interceptor-forge
   forge register
   npm install
   ```
3. Pick a secret token (any long random string) and give it to the app:
   ```
   forge variables set --encrypt INTERCEPTOR_TOKEN <your-token>
   ```
4. Deploy and install on your site:
   ```
   forge deploy
   forge install        # choose Jira and your site
   ```
5. (Optional) other project key or issue type: `forge variables set JIRA_PROJECT ABC`, `forge variables set JIRA_ISSUE_TYPE Bug`, then `forge deploy` again.
6. Get the web trigger URL:
   ```
   forge webtrigger create
   ```
   Pick the installation and `interceptor-intake`. Copy the URL it prints.
7. Tell the Interceptor's uplink where to send (on the PC running the Interceptor, never committed):
   ```
   mkdir -p ~/.config/interceptor
   cat > ~/.config/interceptor/uplink.env <<'CFG'
   FORGE_URL=<the web trigger URL>
   INTERCEPTOR_TOKEN=<your-token>
   MACHINE=GIPC-1
   CFG
   ```
8. Charts: open a machine report issue, then the **Machine trends (Interceptor)** panel button (the app icon under the summary).
9. Test the connection: `python3 ~/interceptor-qnx/interceptor/uplink.py --once-test`. A work order "[GIPC-1] TEST: Uplink connection test..." appears in Jira.

After that, `start.sh` in the Interceptor repo starts the uplink automatically.

## Security
- The web trigger URL is public by design (Forge); every request must carry the secret token (`x-interceptor-token`), compared in constant time. Without it: 401.
- Messages are validated (machine id format, known kinds) before anything is written.
- The app never sends anything back to the machine; the Interceptor is read-only.

## Develop
`npm test` runs the work-order logic against a fake Jira and an in-memory store.

## License
MIT
