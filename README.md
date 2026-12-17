# Browserino

Un piccolo browser per PC (Windows e Mac, basato su Electron) pensato per guardare e salvare video senza pubblicità e popup, con poca RAM.
*A small Electron browser (Windows/Mac) that blocks ads and popups, finds the videos in a page and lets you watch or save them.*

> Progetto personale, nato per risolvere un problema mio: i downloader che trovavo si bloccavano per i timeout o non riuscivano a trovare la sorgente del video. Funziona bene sui siti che uso

## Cosa fa

- **Anti-pubblicità e popup**: blocca elenchi di domini pubblicitari, popup e salti di pagina verso altri siti.
- **Schede**, preferiti, e schede ferme da 10 minuti che si addormentano per liberare RAM.
- **Rileva i video** della pagina (🎬, Ctrl+J): `.m3u8` (HLS), `.mp4`, file audio.
  - **▶ Guarda**: apre il video in un player pulito.
  - **⬇ Scarica**: salva il file; gli HLS vengono uniti in mp4. Gestisce link che scadono (li rinnova guardando la pagina), riprova se la rete balbetta, scarica in parallelo.
  - **🎵 MP3**: ricava solo l'audio.
  - **⏺ Cattura**: se un sito non mostra nessun link scaricabile, copia il video mentre il player della pagina lo riproduce (anche accelerato ×2, ×4, ×8) e lo salva in un file. Non funziona con i DRM.
  - **⚡ Boost**: sui download HLS, il pulsante ⚡ porta le richieste in parallelo da 6 a 16 (se il sito rifiuta, torna da solo a un ritmo più basso).
  - **Barra dei preferiti** sotto l'indirizzo (Ctrl+Maiusc+B la nasconde); clic centrale o Ctrl+clic = nuova scheda, clic destro = menu.
  - **Clic destro** ovunque: incolla, copia, apri link in nuova scheda, "Incolla e vai" nella barra indirizzi.
  - **📺 Twitch**: blocca le pubblicità su twitch.tv (usa lo script vaft di TwitchAdSolutions, licenza MIT). Il pulsante nella barra lo accende e spegne. Twitch cambia spesso, quindi può smettere di funzionare.
  - **Rinomina preferiti**: clic destro sul preferito → Rinomina.
  - **Sposta i preferiti**: trascinali con il mouse, sia nella barra sia nelle tessere della home. Clic destro su un preferito → "Carica anteprima" mette nella tessera una foto del sito (circa 20-60 KB).
  - **🧹 Filtro YouTube**: pulsante "🧹 YT". Nasconde Shorts, banner, sezioni extra, commenti, consigliati ecc. (a scelta), e con "Solo i canali che scelgo" mostra solo i video dei canali nella lista (si aggiungono con "Ammetti il canale di questa pagina"). YouTube cambia spesso: se un filtro smette di funzionare, i selettori sono in `yt-filter.js`.
  - **🗗 Picture in picture**: pulsante nella barra, Ctrl+Maiusc+P o clic destro sul video. Il video resta in una finestrina sopra le altre; premendo di nuovo torna nella pagina.
  - **PiP automatico per sito**: clic destro sul pulsante 🗗 → "PiP automatico su questo sito". Quando lasci la scheda o minimizzi con un video che sta andando, parte da solo; quando torni, rientra. Di base è acceso per twitch.tv e youtube.com.
  - Niente più schermo intero automatico quando parte un video (resta il tasto F o il pulsante del player).
  - Ogni download ha la sua riga con **pausa, riprendi e annulla**.
  - **⬇ Download** (Ctrl+Maiusc+J): un pannello unico, sempre a portata di mano, con i **file** scaricati dalle pagine (zip, pdf, immagini...) e i **video**. Si apre da solo appena parte un download; il pulsante nella barra mostra la percentuale (o quanti ne sono in corso). I file normali si salvano da soli nella cartella Download (se esiste già un file con lo stesso nome diventa «nome (1)»), con pausa, riprendi, annulla, apri e «mostra nella cartella». I programmi (.exe, .msi, .bat...) non si aprono da qui: solo «mostra nella cartella». L'elenco dei file resta anche dopo aver chiuso Browserino; 🧹 toglie dall'elenco quelli finiti.
  - **🕘 Cronologia** (Ctrl+H, su Mac Cmd+Y): le pagine visitate, raggruppate per giorno, con ricerca. Clic per aprire, Ctrl+clic o clic centrale per la nuova scheda, ✕ per toglierne una; «Cancella l'ultima ora / oggi / tutto» (serve un secondo clic per confermare). Si può spegnere con «Salva le pagine che visito». Si salva solo http/https, al massimo 5000 voci, nel file `history.json` dentro la cartella dati di Browserino.
  - **Link che scadono e flussi a pezzi (.m4s)**: Browserino legge la scadenza dai parametri del link (`e=`, `exp=`, `deadline=`, `hdnts=`, `X-Amz-Expires`...) e, se la pagina ne ha già generato uno più fresco, cambia link prima che scada. Se un video dà errore di rete o un blocco lato sito non viene scartato né riprovato all'infinito: aspetta con pause sempre più lunghe e, se non c'è speranza, smette e lo scrive nel 🐞 Log. Le verifiche sono al massimo 3 alla volta, così non intasano la pagina.
  - **Cattura BaseUrl** (🔗 nella barra): mentre navighi, salva subito su file l'indirizzo della cartella di ogni episodio di `videoserver.loonex.eu/episodi/` (toglie `segmentN.ts` / `file.m3u8` e la query, ignora il video finto `1-second-blank-video`). Un indirizzo per riga, senza doppioni anche tra una sessione e l'altra. Clic = acceso/spento; clic destro = scegli il file o mostralo nella cartella. File di default: `Documenti\Browserino\baseurl_log.txt`. È spenta finché non la accendi.
  - **File `init.mp4` e simili** (`init-v1-a1.mp4`, `init_0.m4s`…): sono frammenti di un video a pezzi, non file da scaricare. Non finiscono mai tra i bulk: con 🔗 acceso se ne salva la cartella nel log dei BaseUrl, come per i segment.
  - **Liste sempre aggiornate**: se cancelli, svuoti o modifichi `baseurl_log.txt` / `bulk_urls_log.txt` mentre Browserino è aperto, la lista in memoria si riallinea: a ogni accensione o spegnimento di 🔗 e 📦 rilegge il file, e comunque lo ricontrolla da solo prima di salvare un nuovo indirizzo.
  - **Cattura file bulk** (📦 nella barra, interruttore separato da 🔗): salva subito su file gli indirizzi diretti di archivi, media e documenti che passano mentre navighi (zip, rar, 7z, mp4, mkv, mp3, pdf, epub, cbz, iso, exe…), anche quelli di download avviati o con intestazioni di download. Esclude css, js, font e immagini, e non tocca gli episodi (quelli vanno nel log dei BaseUrl). Log di default: `Documenti\Browserino\bulk_urls_log.txt`. Estensioni, siti, pattern e opzioni si cambiano in `Documenti\Browserino\bulk_config.json` (clic destro su 📦 → «Modifica estensioni e filtri»): si ricarica da solo. Spenta finché non la accendi.
  - **Endpoint API di download** (dentro 📦, clic destro per accendere/spegnere): salva nello stesso file dei bulk (`bulk_urls_log.txt`, una riga per indirizzo, senza doppioni) gli indirizzi delle API che generano i link, anche senza estensione e con query, come `/api/episodes/123/downloads` (richieste `fetch`/`XMLHttpRequest`, navigazioni e frame). I pattern sono in `bulk_config.json`, sotto `api` (`pattern`, `domini`, `rimuoviQuery`). Acceso di default, anche con 📦 spento. Il link finale con `?filename=Episodio.mp4` viene salvato come file bulk (opzione `riconosciFilename`).
  - **Pulizia della sessione**: tasto destro su ⟳ (o Ctrl+Maiusc+Canc) per «Ricarica ignorando la cache» (anche Ctrl+F5), «Pulisci cache e service worker» del sito aperto o di tutti, «Pulisci anche i dati dei siti» (localStorage, IndexedDB: i login restano) e «Esci da tutti i siti» (toglie anche i cookie, chiede conferma con un secondo clic). Non parte mai da sola al cambio scheda: service worker e cache sono per sito, non per scheda, e svuotarli di continuo rallenterebbe le pagine.
- **⏺ REC** (Ctrl+Maiusc+R): registra l'audio che esce dalle casse.
- **🐞 Log**: mostra cosa succede durante un download, utile quando qualcosa va storto.

## Cosa NON fa

- **Non aggira i DRM.** Netflix, Prime, Disney+ e simili restano protetti e vengono rifiutati con un messaggio chiaro.
- Non scarica dirette (live). La cattura registra solo quello che il player riproduce mentre è attiva.
- Non scarica link scaduti che la pagina non rinnova.

Usalo solo su contenuti che hai il diritto di scaricare o registrare. Chi lo usa è responsabile di come lo usa.

## Provarlo

Serve [Node.js](https://nodejs.org).

```bash
npm install
npm start
```

Per `.mp3` e per unire video e audio separati serve **ffmpeg** (nel PATH, accanto all'app, oppure in `Downloads\YT-DLP`).

## Creare l'installer

```bash
npm run dist          # Windows, versione completa  -> dist/Browserino-Setup-x.y.z.exe
npm run dist:demo     # Windows, versione demo
npm run dist:mac      # Mac (da eseguire su un Mac)
```

Su Windows, se electron-builder si lamenta di "Cannot create symbolic link", lancia PowerShell come amministratore o attiva la Modalità sviluppatore di Windows.
Senza un Mac, la build Mac si può fare su GitHub: scheda **Actions → Build Mac → Run workflow**.

Più dettagli in `LEGGIMI-VIDEO.txt`, `LEGGIMI-MAC.txt` e `LEGGIMI-DEMO.txt`.

## Stato

Windows: usato ogni giorno dall'autore. Mac: build previste ma non provate su hardware reale. Segnala i problemi aprendo una issue e allegando il log (🐞 Log → Copia).
