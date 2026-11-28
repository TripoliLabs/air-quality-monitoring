# Remote node configuration

Change a node's reporting interval or sensor offsets without reflashing it (issue #53).
The API queues the setting in ChirpStack as a downlink on fPort 10. ChirpStack sends it
right after the node's next uplink; the node applies it (or rejects it) and about two
minutes later sends a config report on fPort 11. Ingestion stores every report in
`config_reports`, and the API compares it with the command to work out the status.

## Send a command

`POST /sensors/:deviceId/config` needs the admin key (`X-API-Key`). Send exactly one of:

```json
{ "command": "setInterval", "seconds": 600 }
{ "command": "setPmOffset", "pmOffset": -3.5 }
{ "command": "setTempOffset", "temperatureOffset": -1.23 }
```

| Command | Range | Precision |
| --- | --- | --- |
| `setInterval` | 120 to 21600 seconds | whole seconds |
| `setPmOffset` | -50 to 50 µg/m³ | tenths |
| `setTempOffset` | -10 to 10 °C | hundredths |

```bash
curl -X POST "$API/sensors/70b3d57ed0060001/config" \
  -H "X-API-Key: $ADMIN_API_KEY" -H 'Content-Type: application/json' \
  -d '{"command":"setInterval","seconds":600}'
```

| Answer | Meaning |
| --- | --- |
| 202 | Queued in ChirpStack. Not applied yet: read the status below. |
| 400 | Not one of the shapes above, out of range, too precise, or extra fields. |
| 401 | Missing or wrong admin key. |
| 404 | No sensor with that DevEUI. |
| 409 | The sensor is retired. |
| 502 | ChirpStack refused or did not answer. The command is kept as `failed`; send it again. |

Settings are absolute, so the newest command wins: a new POST clears the node's queue in
ChirpStack, queues the new downlink and marks the previous command, if it was still
pending, as `superseded`.

## Read the status

`GET /sensors/:deviceId/config` (public) returns:

- `reported`: the node's latest config report (interval, offsets, last command and its
  result, `reportedAt`), or null;
- `command`: the latest command with its `status`, or null.

| Status | Meaning |
| --- | --- |
| `pending` | Waiting for the node: it has not uplinked yet, or its report has not arrived. |
| `applied` | The first report after the command names its opcode and shows the new value. |
| `rejected` | That report says `out_of_range` or `malformed`; the node kept its old setting. |
| `timed_out` | No matching report within `CONFIG_COMMAND_TIMEOUT_MS` (default 24 h). Check the node is uplinking. |
| `superseded` | A newer command replaced it before the node reported. |
| `failed` | ChirpStack refused the downlink (the POST answered 502). Nothing was sent. |

Every command stays in `config_commands` and every report in `config_reports`, so which
offset a node applied at any time can be worked out later.

## Limits

- The wire format carries no request id. A report is matched to a command by opcode,
  value and time, so two identical commands in a row cannot be told apart.
- `timed_out` is only what the server shows: a downlink ChirpStack already delivered
  cannot be cancelled, and the node may still apply it.
- The API needs `CHIRPSTACK_API_TOKEN`, an API key created in ChirpStack's UI (see
  [production deployment](production-deployment.md), step 7).
