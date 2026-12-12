# 🥤 Tischcurling

Ein Browsergame nach einer in der Schule erfundenen Sportart: Drei Schultische werden der Länge nach aneinandergereiht und Eistee-Flaschen wie beim Curling ins Ziel geschoben. **Zitrone (gelbe Kappe)** gegen **Pfirsich (orange Kappe)**, 1 gegen 1.

**Spielen:** https://tischcurling.geisi.at

![Skizze des Spielfelds](docs/skizze-spielfeld.png)

## Regeln

- Schere-Stein-Papier (2 aus 3) entscheidet. Der Gewinner wählt die Farbe, Gelb beginnt.
- Jeder hat 3 Züge, abwechselnd.
- Die Flasche wird frei positioniert und angeschoben. Loslassen muss man **vor der ersten roten Linie**, sonst ist der Zug ungültig. Wer zu ruckartig schiebt, wirft die Flasche um.
- Die Flasche muss **hinter der Linie im letzten Drittel** stehen bleiben, sonst ist der Wurf ungültig. Punkte gibt es erst ab dem roten Band.
- Rausstoßen ist erlaubt. Umgestoßene oder heruntergefallene Flaschen sind raus. Wer über das Spielfeld hinaus schießt, verliert die Flasche ohne Punkt, der Zug ist aber gültig. Fällt die eigene Flasche nach einer Kollision um oder vom Tisch, ist der Zug trotzdem gültig: Sie ist raus, der Tisch bleibt, wie er ist.
- Bei einem ungültigen Zug kommt nur die geschossene Flasche weg, alle anderen bleiben, wo sie stehen.
- Wertung: auf dem 7,5 cm breiten roten Band 2 Punkte, dahinter 1, großer Kreis 5, kleiner Kreis 10. Mehr als die Hälfte des Flaschenbodens muss im Bereich liegen.
- Bei Gleichstand gibt es ein Stechen mit 1 gegen 1 Zug: zuerst beginnt Orange, danach abwechselnd.

## Modi

- Online 1 gegen 1 per Einladungslink bzw. Spielcode. Wer einem vollen Spiel beitritt, schaut zu.
- Training gegen den Computer in drei Stufen
- Zu zweit an einem Gerät
- Schusstraining ohne Match
- Rangliste (meiste Punkte in der Hauptrunde) und Historie der letzten Online-Spiele

## Technik

- `shared/`: Spiellogik, 2D-Physik (Kreise mit Gleitreibung, Umfallen bei harten Stößen), Wertung und KI. Läuft auf Server und Client.
- `server/`: Node.js-HTTP- und WebSocket-Server. Er rechnet jeden Wurf autoritativ und schickt die Bahn an alle Clients. Rangliste und Spielhistorie liegen in Firestore (Collection aus `LEADERBOARD_COLLECTION`, Test: `leaderboard-test`, Prod: `leaderboard`), lokal in `data/`.
- `public/`: three.js-3D-Darstellung, die Eingabe zum Anschieben und die Oberfläche

```bash
npm install
npm start        # http://localhost:8080
npm test
```

Spielfeld- und Physik-Parameter stehen in `shared/config.js`.

## Deployment

Google Cloud Run (Projekt `tischcurling-geisi`, Region `europe-west1`), je eine Instanz, weil die Spielräume im Speicher liegen.

| Umgebung | Dienst | Adresse |
|---|---|---|
| Test | `tischcurling-test` | https://tischcurling.test.geisi.at |
| Prod | `tischcurling` | https://tischcurling.geisi.at |

Ablauf: Zuerst auf Test, nach Freigabe wird **dasselbe Image** auf Prod übernommen.

```powershell
./scripts/deploy-test.ps1     # aktuellen Stand bauen und auf Test deployen
./scripts/promote-prod.ps1    # Test-Image unverändert auf Prod übernehmen
```
