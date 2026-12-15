# 🥤 Tischcurling

Ein Browsergame nach einer in der Schule erfundenen Sportart: Drei Schultische werden der Länge nach aneinandergereiht und Eistee-Flaschen wie beim Curling ins Ziel geschoben. **Zitrone (gelbe Kappe)** gegen **Pfirsich (orange Kappe)**, 1 gegen 1, online, gegen den Computer oder als Turnier.

**Spielen:** https://tischcurling.geisi.at

<p align="center">
  <img src="docs/screenshots/menue.png" width="250" alt="Hauptmenü">
  <img src="docs/screenshots/spiel.png" width="250" alt="Im Spiel: Flasche anschieben, rechts oben die Übersicht des Zielbereichs">
  <img src="docs/screenshots/rangliste.png" width="250" alt="Rangliste">
</p>

## Regeln

- Schere-Stein-Papier (2 aus 3) entscheidet, der Gewinner wählt die Farbe. Zu zweit an einem Gerät wählt Spieler 1 direkt. Gelb beginnt.
- Jeder hat 3 Züge, abwechselnd.
- Die Flasche wird frei positioniert und angeschoben. Loslassen muss man **vor der ersten roten Linie**. Wer mit Schwung drüberschiebt, lässt automatisch an der Linie los; nur wer langsam drüberschiebt, macht einen ungültigen Zug. Wer zu ruckartig schiebt, wirft die Flasche um.
- Die Flasche muss **hinter der Linie im letzten Drittel** stehen bleiben, sonst ist der Wurf ungültig. Punkte gibt es erst ab dem roten Band.
- Rausstoßen ist erlaubt. Umgestoßene oder heruntergefallene Flaschen sind raus. Wer über das Spielfeld hinaus schießt, verliert die Flasche ohne Punkt, der Zug ist aber gültig. Fällt die eigene Flasche nach einer Kollision um oder vom Tisch, ist der Zug trotzdem gültig: Sie ist raus, der Tisch bleibt, wie er ist.
- Bei einem ungültigen Zug kommt nur die geschossene Flasche weg, alle anderen bleiben, wo sie stehen.
- Wertung: auf dem 7,5 cm breiten roten Band 2 Punkte, dahinter 1, großer Kreis 5, kleiner Kreis 10. Mehr als die Hälfte des Flaschenbodens muss im Bereich liegen.
- Bei Gleichstand gibt es ein Stechen mit 1 gegen 1 Zug: zuerst beginnt Orange, danach abwechselnd.

![Skizze des Spielfelds](docs/skizze-spielfeld.png)

## Modi

- **Online 1 gegen 1** per Einladungslink, Spielcode oder QR-Code (zum schnellen Spielen nebeneinander). Wer einem vollen Spiel beitritt, schaut zu.
- **Online-Turnier** ab 4 Spielern im K.-o.-System: Der Turnierleiter erstellt das Turnier, die anderen treten per QR-Code, Link oder Code bei. Jede Runde wird zufällig gepaart, der Sieger kommt weiter. Bei ungerader Zahl gibt es ein Freilos (möglichst niemand zweimal). Wer in seinem laufenden Spiel länger als 2 Minuten weg ist, verliert kampflos. Am Ende gibt es eine Siegerehrung mit goldener Flasche und Feuerwerk.
- **Training gegen den Computer** in drei Stufen (Leicht, Mittel, Schwer)
- **Zu zweit an einem Gerät**
- **Schusstraining** ohne Match
- **Rangliste:** Top 10 der meisten Punkte in einer Hauptrunde, die letzten Online-Spiele und die Turniersieger (meiste Turniersiege)

<p align="center">
  <img src="docs/screenshots/turnier-anmeldung.png" width="250" alt="Turnier-Anmeldung mit QR-Code">
  <img src="docs/screenshots/turnier-uebersicht.png" width="250" alt="Turnierübersicht mit Runden und Freilos">
  <img src="docs/screenshots/siegerehrung.png" width="250" alt="Siegerehrung mit goldener Flasche und Feuerwerk">
</p>

## Technik

- `shared/`: Spiellogik, 2D-Physik (Kreise mit Gleitreibung, Umfallen bei harten Stößen), Wertung und KI. Läuft auf Server und Client.
- `server/`: Node.js-HTTP- und WebSocket-Server. Er rechnet jeden Wurf autoritativ und schickt die Bahn an alle Clients. `tournament.js` enthält die Turnierlogik (Auslosung, Freilose, Runden), jedes Turnierspiel ist ein normaler Spielraum. Rangliste, Spielhistorie und Turniersiege liegen in Firestore (Collections `<LEADERBOARD_COLLECTION>`, `…-games` und `…-tournaments`; Test: `leaderboard-test`, Prod: `leaderboard`), lokal in `data/`.
- `public/`: three.js-3D-Darstellung, die Eingabe zum Anschieben, die Oberfläche und das Feuerwerk. QR-Codes werden im Browser erzeugt (`qrcode-generator`), ohne externen Dienst.

```bash
npm install
npm start        # http://localhost:8080
npm test
```

Spielfeld- und Physik-Parameter stehen in `shared/config.js`.

## Deployment

Google Cloud Run (Projekt `tischcurling-geisi`, Region `europe-west1`), je eine Instanz, weil Spielräume und Turniere im Speicher liegen.

| Umgebung | Dienst | Adresse |
|---|---|---|
| Test | `tischcurling-test` | https://tischcurling.test.geisi.at |
| Prod | `tischcurling` | https://tischcurling.geisi.at |

Ablauf: Zuerst auf Test, nach Freigabe wird **dasselbe Image** auf Prod übernommen.

```powershell
./scripts/deploy-test.ps1     # aktuellen Stand bauen und auf Test deployen
./scripts/promote-prod.ps1    # Test-Image unverändert auf Prod übernehmen
```
