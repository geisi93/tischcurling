# Übernimmt exakt das Image, das gerade auf TEST läuft, auf PROD (tischcurling.geisi.at).
# Erst nach Freigabe ausführen.
$ErrorActionPreference = 'Stop'
$p = 'tischcurling-geisi'; $r = 'europe-west1'
$rev = gcloud run services describe tischcurling-test --project $p --region $r --format="value(status.latestReadyRevisionName)"
$img = gcloud run revisions describe $rev --project $p --region $r --format="value(status.imageDigest)"
Write-Host "Übernehme $img (Test-Revision $rev) auf PROD"
gcloud run deploy tischcurling --image $img --update-env-vars LEADERBOARD_COLLECTION=leaderboard --project $p --region $r --quiet
