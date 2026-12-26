# Caddie

Personal golf GPS + stats web app (installable on iPhone home screen). Served from `docs/` via GitHub Pages.

## Data model (documents, synced via Supabase `golf_docs`)
- `profile` — units, handicap, bag `[{id,name,carry}]`, preferred tee per course
- `rounds/<id>` — `{courseId, teeId, date, startedAt, finishedAt, currentHole, holes:{n:{strokes,putts,fairway,penalties,pin}}, shots:[]}`
  - `shots` is reserved for Step 2: `{hole, seq, club, lie, from:[lat,lon], to:[lat,lon], distToPinBefore, penalty}` feeds strokes gained.

## Course data
`docs/courses.json` built by `tools/build_courses.py` from:
- golf.co.nz club scorecards (par, SI, metres, CR/slope per tee)
- OpenStreetMap golf features (holes, greens, tees, bunkers, water, fairways) © OSM contributors, ODbL
Green front/middle/back = intersection of the green polygon with the approach line through its centroid.
Per-tee starting point = walked back along the OSM hole line by the card distance (approximate).
Known gaps: Mangawhai 11 tee estimated (OSM shows old routing); Helensville/Mangawhai have no fairway polygons.

## Sync
Create a Supabase project, run `supabase.sql`, put URL + anon key in `docs/config.js`. Without it the app saves to the device only.
