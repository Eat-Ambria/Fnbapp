# LMS `get_user_list` API

```
POST https://gyv.inqcrm.in/api/v1/createcommon_api/get_user_list
Content-Type: application/json
```

No auth required — same no-real-auth pattern as every other LMS endpoint (`processerp_api/*`).

## Request body

```json
{ "search_byuserid": "" }
```

`search_byuserid` is misleadingly named — confirmed live, it's a **name substring filter** matched against `username`, not a numeric id lookup (`"search_byuserid": "12"` returns 0 matches; `"search_byuserid": "Himanshu"` returns user id 12, username "Himanshu"). Leave it blank to get every user — confirmed live: 80 users, no pagination.

## Response

```json
{
  "userdata": [
    {
      "id": 1,
      "username": "admin",
      "firstname": "Admin",
      "lastname": "",
      "usercompcode": "GYV",
      "usertype": "adm",
      "phonenumber": "9435175798",
      "email": "",
      "userstatus": "Y",
      "sewdepart": "Catering,Decor,Entertainment,VENUE",
      "designation": "3,6,16,19",
      "superadminyn": "Y",
      "created_at": "2024-02-22T05:03:13.000Z",
      "updated_at": "2026-11-14T15:55:07.000Z"
    }
  ],
  "message": null,
  "status": true
}
```

## Key fields

- `id` — the numeric LMS user id. This is exactly what shows up as `fisc_entryby` / `dhc_decor_entryby` / etc. (who created a contract) on every department's contract-list endpoint, and what write endpoints expect for `loggeduserid`.
- `username` / `firstname` — display name.
- `userstatus` — `"Y"` for active (`"N"` presumably for deactivated, not confirmed live).
- `sewdepart` — comma-separated department access (Catering/Decor/Entertainment/VENUE).

## How Ambria Ops uses this today

Ambria Ops does **not** call this endpoint. Instead it keeps its own manual mapping on `profiles.lms_user_id` (one column, hand-set per staff member), used in both directions:

- **Reading from LMS** (`supabase/functions/sync-events/index.ts`): builds `lms_user_id -> name` once per sync run straight from `select lms_user_id, name from profiles where lms_user_id is not null`, then matches it against each contract's numeric `entryby`-style field to resolve "Created by (LMS)".
- **Writing to LMS** (`supabase/functions/lms-push/index.ts`, used by the Quote Calculator's "Push to LMS"): looks up the *pushing user's own* `profiles.lms_user_id` and sends it as `loggeduserid`. Gated client-side (`src/modules/quote/QuoteCalculator.jsx`) — blocks the push with "LMS user not mapped, contact admin" if that field is empty.

`profiles.lms_user_id` is view-only in the app today (Users.jsx just shows a Y/N badge with the id in a tooltip) — there's no in-app editor, so mapping a new staff member currently requires a direct SQL update.

This `get_user_list` endpoint is the actual source of truth on LMS's side — useful for another system that wants id↔name resolution without needing Ambria Ops' own manually-maintained column, or for backfilling/auditing which Ambria Ops users are missing a correct `lms_user_id`.
