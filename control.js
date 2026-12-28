'use strict';

// About section: show the app's real version (package.json via main process)
(function () {
  const el = document.getElementById('about-version');
  if (el && window.electronAPI && window.electronAPI.getAppVersion) {
    window.electronAPI.getAppVersion()
      .then((v) => { if (v) el.textContent = 'v' + v; })
      .catch(() => {});
  }
})();

/* ═══════════════════════════════════════════════════════
   LiveText — control.js
   Operator control panel logic
═══════════════════════════════════════════════════════ */

// ── Global state ─────────────────────────────────────
let liveMode     = true;   // ON by default — output mirrors typing in real time
let exportFormat = 'txt';
const sessionLog = [];
let _suppressEditBroadcast = false;

// ── Live page navigation state (livetext mode) ───────
let livePages     = [];  // pages of maxLines lines each
let livePageIndex = -1;  // -1 = live (follow typing), 0+ = showing page N

let settings = {
  fontFamily:   'Frank Ruhl Libre',
  fontSize:     48,
  textColor:    '#ffffff',
  bold:         false,
  italic:       false,
  underline:    false,
  textAlign:    'right',
  direction:    'rtl',
  strokeColor:  '#000000',
  strokeWidth:  0,
  bgColor:      '#000000',
  bgOpacity:    0,
  padding:      16,
  paddingH:     16,
  maxLines:     3,
  scrollSpeed:  0,
  scrollDir:    'up',
  outputMode:   'livetext',  // 'livetext' | 'prompter'
  prompterZoom: 2.0          // 1.0 = same scale as editor, 2.0 = 2x bigger text on output
};

// ── AI captions hooks (ai/ai-controller.js defines LtAi) ──
// Typed LiveText must keep working if the AI scripts fail to load, so every LtAi call goes
// through these guards.
const aiLoaded  = () => typeof LtAi !== 'undefined';
const aiRunning = () => aiLoaded() && LtAi.isRunning();
// AI captions own the editor and the output while they run. A voice-follow run (AI listening in
// prompter mode) owns neither: the script stays editable and prompter mode works as typed.
const captionsRunning = () => aiRunning() && !(typeof LtAi.isPrompterRun === 'function' && LtAi.isPrompterRun());
// While AI captions run, the editor and the output are theirs: refuse the action and say why
// on the toolbar badge (visible from any tab). Returns true when refused.
function refusedDuringAi() {
  if (!aiRunning()) return false;
  LtAi.notice('עצרו את תמלול ה-AI קודם', 'Stop AI captions first');
  return true;
}
// The same refusal, for actions that only clash with AI captions (a voice-follow run allows them).
function refusedDuringCaptions() {
  return captionsRunning() && refusedDuringAi();
}

// ── DOM references ────────────────────────────────────
const editor            = document.getElementById('editor');
const virtualDoc        = document.getElementById('virtual-doc');
const editorPreviewBadge = document.getElementById('editor-preview-badge');
const prompterInlineEditor = document.getElementById('prompter-inline-editor');

// Toolbar
const btnBold           = document.getElementById('btn-bold');
const btnItalic         = document.getElementById('btn-italic');
const btnUnderline      = document.getElementById('btn-underline');
const btnRtl            = document.getElementById('btn-rtl');
const btnLtr            = document.getElementById('btn-ltr');
const btnClear          = document.getElementById('btn-clear');
const btnClearDisplay   = document.getElementById('btn-clear-display');
const btnPush           = document.getElementById('btn-push');
const liveModeCb        = document.getElementById('live-mode-cb');

// Page navigation
const btnNavPrev        = document.getElementById('btn-nav-prev');
const btnNavNext        = document.getElementById('btn-nav-next');
const btnNavLive        = document.getElementById('btn-nav-live');

// Session log
const sessionLogEl      = document.getElementById('session-log');
const logCountEl        = document.getElementById('log-count');
const logFileWarnEl     = document.getElementById('log-file-warn');
const sessionLogHeaderEl = document.getElementById('session-log-header');
const btnLogExport      = document.getElementById('btn-log-export');

// Settings panel – typography
const fontFamilyEl      = document.getElementById('font-family');
const fontSizeNum       = document.getElementById('font-size-num');
const fontSizeSlider    = document.getElementById('font-size-slider');
const fontSizeVal       = document.getElementById('font-size-val');
const textColorEl       = document.getElementById('text-color');
const settingsBold      = document.getElementById('settings-bold');
const settingsItalic    = document.getElementById('settings-italic');
const settingsUnderline = document.getElementById('settings-underline');

// Settings panel – stroke
const strokeColorEl     = document.getElementById('stroke-color');
const strokeWidthEl     = document.getElementById('stroke-width');
const strokeWidthVal    = document.getElementById('stroke-width-val');

// Settings panel – background
const bgColorEl         = document.getElementById('bg-color');
const bgOpacityEl       = document.getElementById('bg-opacity');
const bgOpacityVal      = document.getElementById('bg-opacity-val');
const paddingEl         = document.getElementById('padding');
const paddingVal        = document.getElementById('padding-val');
const paddingHEl        = document.getElementById('padding-h');
const paddingHVal       = document.getElementById('padding-h-val');

// Settings panel – position
const winWidthEl        = document.getElementById('win-width');
const winHeightEl       = document.getElementById('win-height');
const winXEl            = document.getElementById('win-x');
const winYEl            = document.getElementById('win-y');
const btnApplyPos       = document.getElementById('btn-apply-pos');
const displaySelect     = document.getElementById('display-select');

// Settings panel – lines
const maxLinesEl        = document.getElementById('max-lines');

// Presets
const presetLoadEl      = document.getElementById('preset-load');
const btnLoadPreset     = document.getElementById('btn-load-preset');
const presetNameEl      = document.getElementById('preset-name');
const btnSavePreset     = document.getElementById('btn-save-preset');

// Export
const exportFilenameEl  = document.getElementById('export-filename');
const btnExport         = document.getElementById('btn-export');
const exportStatusEl    = document.getElementById('export-status');
const langSelectEl      = document.getElementById('lang-select');

// ── Built-in presets ──────────────────────────────────
const BUILTIN_PRESETS = {
  __lower_third: {
    fontFamily: 'Frank Ruhl Libre', fontSize: 48,
    textColor: '#ffffff', bold: false, italic: false, underline: false,
    textAlign: 'right', direction: 'rtl',
    strokeColor: '#000000', strokeWidth: 2,
    bgColor: '#000000', bgOpacity: 70, padding: 16, maxLines: 2,
    winX: 100, winY: 800, winWidth: 800, winHeight: 200
  },
  __full_subtitle: {
    fontFamily: 'Heebo', fontSize: 36,
    textColor: '#ffffff', bold: false, italic: false, underline: false,
    textAlign: 'center', direction: 'rtl',
    strokeColor: '#000000', strokeWidth: 3,
    bgColor: '#000000', bgOpacity: 50, padding: 24, maxLines: 3,
    winX: 100, winY: 700, winWidth: 1000, winHeight: 300
  },
  __minimal: {
    fontFamily: 'Frank Ruhl Libre', fontSize: 42,
    textColor: '#ffffff', bold: false, italic: false, underline: false,
    textAlign: 'right', direction: 'rtl',
    strokeColor: '#000000', strokeWidth: 4,
    bgColor: '#000000', bgOpacity: 0, padding: 8, maxLines: 3,
    winX: 100, winY: 800, winWidth: 800, winHeight: 200
  }
};

/* ═══════════════════════════════════════════════════════
   i18n — UI translations for DE / ES / FR / IT / NL / PT
   Keys are the trimmed English textContent of .lang-en spans.
═══════════════════════════════════════════════════════ */
let _activeLang = 'he';

const TRANSLATIONS = {
  de: {
    'LIVE':'LIVE','Mark':'Marke','Edit Win':'Bearbeiten','Reposition':'Position',
    'Text colour':'Textfarbe','Custom':'Benutzerd.','Apply':'Anwenden',
    'Clear colour':'Farbe löschen','Highlight':'Markierung','Remove highlight':'Mark. entf.',
    'Find':'Suchen','Live Text':'Live Text','Prompter':'Prompter','Default':'Standard',
    'Open':'Öffnen','Close':'Schließen','Preview':'Vorschau','Sync':'Sync',
    'Text':'Text','Nikud':'Nikud','Presets':'Voreinst.','Keys':'Tasten',
    'Up':'Hoch','Stop':'Stop','Down':'Runter',
    'Typography':'Typografie','Font':'Schrift','Size':'Größe','Color':'Farbe',
    'Format':'Format','Align':'Ausricht.','Lines':'Zeilen','Max lines':'Max. Zeilen',
    'Stroke':'Umriss','Width':'Breite','Background':'Hintergrund','Opacity':'Deckkraft',
    'Padding':'Abstand','Margins':'Ränder','H. Margin':'H. Rand',
    'Export Session':'Sitzung export.','Filename':'Dateiname','Export':'Export',
    'About':'Info','Live translation overlay for broadcast':'Live-Übersetzungs-Overlay für Sendungen',
    'Creator':'Ersteller','Website':'Webseite','User Guide':'Benutzerhandb.',
    'Jump Markers':'Sprungmarken',
    'Add a marker with Ctrl+M or the ⚑ button. Click "Jump" to go to it.':'Marke mit Ctrl+M oder ⚑ hinzufügen. „Sprung" zum Navigieren.',
    'Add':'Hinz.','Clear all markers':'Alle Marken löschen','Go Live':'Zu Live',
    'Marker List':'Markerliste','No markers yet':'Noch keine Marken',
    'Click a row to rebind. Press Escape to cancel.':'Zeile klicken zum Ändern. Escape zum Abbrechen.',
    'Key Bindings':'Tastenkürzel','Reset All':'Alle zurücksetzen',
    'MIDI Control':'MIDI-Steuerung',
    'Connect a MIDI controller and click "Learn" to map an action.':'MIDI anschließen und „Lernen" klicken.',
    'Initialising…':'Initialisierung…','Clear All':'Alle löschen',
    'Move output here':'Ausgabe hierher','Set marker':'Marke setzen',
    'Cut':'Ausschneiden','Copy':'Kopieren','Paste':'Einfügen',
    'Session Log':'Sitzungsprotok.','entries':'Einträge',
    'No saved presets':'Keine Voreinst.','Load preset…':'Voreinst. laden…',
    'Load':'Laden','Save':'Speichern','Edit':'Bearb.','Out':'Ausgang',
    'Clear':'Löschen','Hide':'Verstecken','Push ↵':'Senden ↵',
    'Skip setup':'Setup überspringen','What are you doing today?':'Was tun Sie heute?',
    'Back':'Zurück','Next':'Weiter','Position Output':'Ausgabe posit.',
    'Fit':'Anpassen','Lower Third':'Unteres Drittel','Top Strip':'Oberer Streifen',
    'Center':'Mitte','Fullscreen':'Vollbild','Quit LiveText?':'LiveText beenden?',
    'Save the project (text, markers and settings) before quitting?':'Projekt vor dem Beenden speichern?',
    '💾 Save Project & Quit':'💾 Speichern & Beenden','📄 Export Word & Quit':'📄 Word & Beenden',
    'Discard & Quit':'Verwerfen & Beenden','Cancel':'Abbrechen',
    'Click a nikud to insert it after the cursor. Shortcut: Alt+1–9.':'Nikud anklicken zum Einfügen. Kürzel: Alt+1–9.',
  },
  es: {
    'LIVE':'DIRECTO','Mark':'Marca','Edit Win':'Editar','Reposition':'Posición',
    'Text colour':'Color texto','Custom':'Personaliz.','Apply':'Aplicar',
    'Clear colour':'Borrar color','Highlight':'Resaltar','Remove highlight':'Quitar resalt.',
    'Find':'Buscar','Live Text':'Texto en vivo','Prompter':'Prompter','Default':'Predet.',
    'Open':'Abrir','Close':'Cerrar','Preview':'Vista previa','Sync':'Sync',
    'Text':'Texto','Nikud':'Nikud','Presets':'Ajustes','Keys':'Teclas',
    'Up':'Arriba','Stop':'Stop','Down':'Abajo',
    'Typography':'Tipografía','Font':'Fuente','Size':'Tamaño','Color':'Color',
    'Format':'Formato','Align':'Alinear','Lines':'Líneas','Max lines':'Máx. líneas',
    'Stroke':'Contorno','Width':'Grosor','Background':'Fondo','Opacity':'Opacidad',
    'Padding':'Relleno','Margins':'Márgenes','H. Margin':'Margen H.',
    'Export Session':'Export. sesión','Filename':'Nombre archivo','Export':'Exportar',
    'About':'Acerca de','Live translation overlay for broadcast':'Subtítulos en vivo para transmisión',
    'Creator':'Creador','Website':'Sitio web','User Guide':'Guía usuario',
    'Jump Markers':'Marcadores',
    'Add a marker with Ctrl+M or the ⚑ button. Click "Jump" to go to it.':'Marca con Ctrl+M o ⚑. Clic en "Ir" para navegar.',
    'Add':'Añadir','Clear all markers':'Borrar todos marc.','Go Live':'Ir en directo',
    'Marker List':'Lista marc.','No markers yet':'Sin marcadores',
    'Click a row to rebind. Press Escape to cancel.':'Fila para reasignar. Escape para cancelar.',
    'Key Bindings':'Atajos teclado','Reset All':'Restablecer todo',
    'MIDI Control':'Control MIDI',
    'Connect a MIDI controller and click "Learn" to map an action.':'Conecta MIDI y clic en "Aprender".',
    'Initialising…':'Iniciando…','Clear All':'Borrar todo',
    'Move output here':'Mover salida aquí','Set marker':'Fijar marca',
    'Cut':'Cortar','Copy':'Copiar','Paste':'Pegar',
    'Session Log':'Registro sesión','entries':'entradas',
    'No saved presets':'Sin ajustes guard.','Load preset…':'Cargar ajuste…',
    'Load':'Cargar','Save':'Guardar','Edit':'Editar','Out':'Salida',
    'Clear':'Borrar','Hide':'Ocultar','Push ↵':'Enviar ↵',
    'Skip setup':'Omitir config.','What are you doing today?':'¿Qué hace hoy?',
    'Back':'Atrás','Next':'Siguiente','Position Output':'Posicionar salida',
    'Fit':'Ajustar','Lower Third':'Tercio inferior','Top Strip':'Franja superior',
    'Center':'Centro','Fullscreen':'Pantalla completa','Quit LiveText?':'¿Cerrar LiveText?',
    'Save the project (text, markers and settings) before quitting?':'¿Guardar proyecto antes de salir?',
    '💾 Save Project & Quit':'💾 Guardar & Salir','📄 Export Word & Quit':'📄 Word & Salir',
    'Discard & Quit':'Descartar & Salir','Cancel':'Cancelar',
    'Click a nikud to insert it after the cursor. Shortcut: Alt+1–9.':'Clic en nikud para insertar. Atajo: Alt+1–9.',
  },
  fr: {
    'LIVE':'DIRECT','Mark':'Repère','Edit Win':'Éditer','Reposition':'Position',
    'Text colour':'Couleur texte','Custom':'Personnalisé','Apply':'Appliquer',
    'Clear colour':'Effacer couleur','Highlight':'Surbrillance','Remove highlight':'Suppr. surb.',
    'Find':'Chercher','Live Text':'Texte direct','Prompter':'Prompteur','Default':'Défaut',
    'Open':'Ouvrir','Close':'Fermer','Preview':'Aperçu','Sync':'Sync',
    'Text':'Texte','Nikud':'Nikud','Presets':'Préréglages','Keys':'Touches',
    'Up':'Haut','Stop':'Stop','Down':'Bas',
    'Typography':'Typographie','Font':'Police','Size':'Taille','Color':'Couleur',
    'Format':'Format','Align':'Align.','Lines':'Lignes','Max lines':'Lignes max',
    'Stroke':'Contour','Width':'Épaisseur','Background':'Arrière-plan','Opacity':'Opacité',
    'Padding':'Espacement','Margins':'Marges','H. Margin':'Marge H.',
    'Export Session':'Export. session','Filename':'Nom fichier','Export':'Exporter',
    'About':'À propos','Live translation overlay for broadcast':'Sous-titres live pour la diffusion',
    'Creator':'Créateur','Website':'Site web','User Guide':'Guide util.',
    'Jump Markers':'Repères',
    'Add a marker with Ctrl+M or the ⚑ button. Click "Jump" to go to it.':'Repère avec Ctrl+M ou ⚑. Cliquer sur « Aller ».',
    'Add':'Ajouter','Clear all markers':'Effacer tous repères','Go Live':'En direct',
    'Marker List':'Liste repères','No markers yet':'Aucun repère',
    'Click a row to rebind. Press Escape to cancel.':'Ligne pour modifier. Échap pour annuler.',
    'Key Bindings':'Raccourcis','Reset All':'Tout réinitialiser',
    'MIDI Control':'Contrôle MIDI',
    'Connect a MIDI controller and click "Learn" to map an action.':'Brancher MIDI et cliquer sur « Apprendre ».',
    'Initialising…':'Initialisation…','Clear All':'Tout effacer',
    'Move output here':'Déplacer sortie ici','Set marker':'Définir repère',
    'Cut':'Couper','Copy':'Copier','Paste':'Coller',
    'Session Log':'Journal session','entries':'entrées',
    'No saved presets':'Aucun préréglage','Load preset…':'Charger prérégl.…',
    'Load':'Charger','Save':'Enreg.','Edit':'Modif.','Out':'Sortie',
    'Clear':'Effacer','Hide':'Masquer','Push ↵':'Envoyer ↵',
    'Skip setup':'Ignorer config.','What are you doing today?':'Que faites-vous aujourd\'hui ?',
    'Back':'Retour','Next':'Suivant','Position Output':'Position sortie',
    'Fit':'Ajuster','Lower Third':'Tiers inférieur','Top Strip':'Bande sup.',
    'Center':'Centre','Fullscreen':'Plein écran','Quit LiveText?':'Quitter LiveText ?',
    'Save the project (text, markers and settings) before quitting?':'Enregistrer le projet avant de quitter ?',
    '💾 Save Project & Quit':'💾 Enreg. & Quitter','📄 Export Word & Quit':'📄 Word & Quitter',
    'Discard & Quit':'Abandonner & Quitter','Cancel':'Annuler',
    'Click a nikud to insert it after the cursor. Shortcut: Alt+1–9.':'Clic sur nikud pour insérer. Raccourci : Alt+1–9.',
  },
  it: {
    'LIVE':'IN ONDA','Mark':'Segnaposto','Edit Win':'Modifica','Reposition':'Posizione',
    'Text colour':'Colore testo','Custom':'Pers.','Apply':'Applica',
    'Clear colour':'Cancella colore','Highlight':'Evidenzia','Remove highlight':'Rimuovi evid.',
    'Find':'Cerca','Live Text':'Testo in onda','Prompter':'Gobbo','Default':'Predefinito',
    'Open':'Apri','Close':'Chiudi','Preview':'Anteprima','Sync':'Sincron.',
    'Text':'Testo','Nikud':'Nikud','Presets':'Preimpost.','Keys':'Tasti',
    'Up':'Su','Stop':'Stop','Down':'Giù',
    'Typography':'Tipografia','Font':'Carattere','Size':'Dimensione','Color':'Colore',
    'Format':'Formato','Align':'Allinea','Lines':'Righe','Max lines':'Righe max',
    'Stroke':'Contorno','Width':'Spessore','Background':'Sfondo','Opacity':'Opacità',
    'Padding':'Spaziatura','Margins':'Margini','H. Margin':'Margine O.',
    'Export Session':'Esporta sess.','Filename':'Nome file','Export':'Esporta',
    'About':'Info','Live translation overlay for broadcast':'Sottotitoli live per trasmissioni',
    'Creator':'Creatore','Website':'Sito web','User Guide':'Guida utente',
    'Jump Markers':'Indicatori',
    'Add a marker with Ctrl+M or the ⚑ button. Click "Jump" to go to it.':'Indic. con Ctrl+M o ⚑. Clic su "Vai".',
    'Add':'Aggiungi','Clear all markers':'Cancella tutti','Go Live':'Vai in onda',
    'Marker List':'Lista indic.','No markers yet':'Nessun indic.',
    'Click a row to rebind. Press Escape to cancel.':'Clic su riga per modificare. Escape per annullare.',
    'Key Bindings':'Tasti rapidi','Reset All':'Ripristina tutto',
    'MIDI Control':'Controllo MIDI',
    'Connect a MIDI controller and click "Learn" to map an action.':'Collega MIDI e clicca "Impara".',
    'Initialising…':'Inizializzazione…','Clear All':'Cancella tutto',
    'Move output here':'Sposta uscita qui','Set marker':'Imposta indic.',
    'Cut':'Taglia','Copy':'Copia','Paste':'Incolla',
    'Session Log':'Registro sess.','entries':'voci',
    'No saved presets':'Nessuna preimpost.','Load preset…':'Carica preim.…',
    'Load':'Carica','Save':'Salva','Edit':'Modif.','Out':'Uscita',
    'Clear':'Cancella','Hide':'Nascondi','Push ↵':'Invia ↵',
    'Skip setup':'Salta config.','What are you doing today?':'Cosa stai facendo oggi?',
    'Back':'Indietro','Next':'Avanti','Position Output':'Posizione uscita',
    'Fit':'Adatta','Lower Third':'Terzo inferiore','Top Strip':'Striscia sup.',
    'Center':'Centro','Fullscreen':'Schermo intero','Quit LiveText?':'Chiudere LiveText?',
    'Save the project (text, markers and settings) before quitting?':'Salvare il progetto prima di uscire?',
    '💾 Save Project & Quit':'💾 Salva & Esci','📄 Export Word & Quit':'📄 Word & Esci',
    'Discard & Quit':'Scarta & Esci','Cancel':'Annulla',
    'Click a nikud to insert it after the cursor. Shortcut: Alt+1–9.':'Clic su nikud per inserire. Scorciatoia: Alt+1–9.',
  },
  nl: {
    'LIVE':'LIVE','Mark':'Markering','Edit Win':'Bewerken','Reposition':'Positie',
    'Text colour':'Tekstkleur','Custom':'Aangep.','Apply':'Toepassen',
    'Clear colour':'Kleur wissen','Highlight':'Markeren','Remove highlight':'Mark. verw.',
    'Find':'Zoeken','Live Text':'Live tekst','Prompter':'Prompter','Default':'Standaard',
    'Open':'Openen','Close':'Sluiten','Preview':'Voorbeeld','Sync':'Sync',
    'Text':'Tekst','Nikud':'Nikud','Presets':'Instellingen','Keys':'Sneltoetsen',
    'Up':'Omhoog','Stop':'Stop','Down':'Omlaag',
    'Typography':'Typografie','Font':'Lettertype','Size':'Grootte','Color':'Kleur',
    'Format':'Opmaak','Align':'Uitlijnen','Lines':'Regels','Max lines':'Max. regels',
    'Stroke':'Omlijning','Width':'Breedte','Background':'Achtergrond','Opacity':'Dekking',
    'Padding':'Opvulling','Margins':'Marges','H. Margin':'H. Marge',
    'Export Session':'Sessie export.','Filename':'Bestandsnaam','Export':'Exporteren',
    'About':'Over','Live translation overlay for broadcast':'Live vertaaloverlay voor uitzendingen',
    'Creator':'Maker','Website':'Website','User Guide':'Gebruikersgids',
    'Jump Markers':'Markeringen',
    'Add a marker with Ctrl+M or the ⚑ button. Click "Jump" to go to it.':'Markering met Ctrl+M of ⚑. Klik op "Ga".',
    'Add':'Toevoegen','Clear all markers':'Alle mark. wissen','Go Live':'Ga live',
    'Marker List':'Markeringslijst','No markers yet':'Nog geen mark.',
    'Click a row to rebind. Press Escape to cancel.':'Klik rij om te wijzigen. Escape om te annuleren.',
    'Key Bindings':'Sneltoetsen','Reset All':'Alles resetten',
    'MIDI Control':'MIDI-bediening',
    'Connect a MIDI controller and click "Learn" to map an action.':'MIDI aansluiten en op "Leren" klikken.',
    'Initialising…':'Initialiseren…','Clear All':'Alles wissen',
    'Move output here':'Uitvoer hier','Set marker':'Mark. instellen',
    'Cut':'Knippen','Copy':'Kopiëren','Paste':'Plakken',
    'Session Log':'Sessielogboek','entries':'vermeld.',
    'No saved presets':'Geen inst. opgesl.','Load preset…':'Instelling laden…',
    'Load':'Laden','Save':'Opslaan','Edit':'Bewerk.','Out':'Uitgang',
    'Clear':'Wissen','Hide':'Verbergen','Push ↵':'Sturen ↵',
    'Skip setup':'Setup overslaan','What are you doing today?':'Wat doet u vandaag?',
    'Back':'Terug','Next':'Volgende','Position Output':'Uitvoer posit.',
    'Fit':'Passen','Lower Third':'Onderste derde','Top Strip':'Bovenste strook',
    'Center':'Midden','Fullscreen':'Volledig scherm','Quit LiveText?':'LiveText afsluiten?',
    'Save the project (text, markers and settings) before quitting?':'Project opslaan voor het afsluiten?',
    '💾 Save Project & Quit':'💾 Opslaan & Afsluiten','📄 Export Word & Quit':'📄 Word & Afsluiten',
    'Discard & Quit':'Verwerpen & Afsluiten','Cancel':'Annuleren',
    'Click a nikud to insert it after the cursor. Shortcut: Alt+1–9.':'Klik nikud om in te voegen. Sneltoets: Alt+1–9.',
  },
  pt: {
    'LIVE':'AO VIVO','Mark':'Marcador','Edit Win':'Editar','Reposition':'Posição',
    'Text colour':'Cor do texto','Custom':'Personaliz.','Apply':'Aplicar',
    'Clear colour':'Limpar cor','Highlight':'Destacar','Remove highlight':'Remover dest.',
    'Find':'Pesquisar','Live Text':'Texto ao vivo','Prompter':'Teleprompter','Default':'Padrão',
    'Open':'Abrir','Close':'Fechar','Preview':'Visualizar','Sync':'Sincron.',
    'Text':'Texto','Nikud':'Nikud','Presets':'Predefinições','Keys':'Teclas',
    'Up':'Cima','Stop':'Stop','Down':'Baixo',
    'Typography':'Tipografia','Font':'Fonte','Size':'Tamanho','Color':'Cor',
    'Format':'Formato','Align':'Alinhar','Lines':'Linhas','Max lines':'Máx. linhas',
    'Stroke':'Contorno','Width':'Espessura','Background':'Fundo','Opacity':'Opacidade',
    'Padding':'Espaçamento','Margins':'Margens','H. Margin':'Margem H.',
    'Export Session':'Export. sessão','Filename':'Nome ficheiro','Export':'Exportar',
    'About':'Sobre','Live translation overlay for broadcast':'Legenda em tempo real para transmissão',
    'Creator':'Criador','Website':'Site web','User Guide':'Guia utilizador',
    'Jump Markers':'Marcadores',
    'Add a marker with Ctrl+M or the ⚑ button. Click "Jump" to go to it.':'Marcador com Ctrl+M ou ⚑. Clic em "Ir".',
    'Add':'Adicionar','Clear all markers':'Limpar todos marc.','Go Live':'Ao vivo',
    'Marker List':'Lista marc.','No markers yet':'Sem marcadores',
    'Click a row to rebind. Press Escape to cancel.':'Linha para reconfigurar. Escape para cancelar.',
    'Key Bindings':'Atalhos teclado','Reset All':'Repor tudo',
    'MIDI Control':'Controlo MIDI',
    'Connect a MIDI controller and click "Learn" to map an action.':'Ligar MIDI e clicar "Aprender".',
    'Initialising…':'Inicializando…','Clear All':'Limpar tudo',
    'Move output here':'Mover saída aqui','Set marker':'Definir marc.',
    'Cut':'Cortar','Copy':'Copiar','Paste':'Colar',
    'Session Log':'Registo sessão','entries':'entradas',
    'No saved presets':'Sem predefinições','Load preset…':'Carreg. predef.…',
    'Load':'Carregar','Save':'Guardar','Edit':'Editar','Out':'Saída',
    'Clear':'Limpar','Hide':'Ocultar','Push ↵':'Enviar ↵',
    'Skip setup':'Ignorar config.','What are you doing today?':'O que está a fazer hoje?',
    'Back':'Voltar','Next':'Seguinte','Position Output':'Posicionar saída',
    'Fit':'Ajustar','Lower Third':'Terço inferior','Top Strip':'Faixa superior',
    'Center':'Centro','Fullscreen':'Ecrã completo','Quit LiveText?':'Fechar LiveText?',
    'Save the project (text, markers and settings) before quitting?':'Guardar o projeto antes de sair?',
    '💾 Save Project & Quit':'💾 Guardar & Sair','📄 Export Word & Quit':'📄 Word & Sair',
    'Discard & Quit':'Descartar & Sair','Cancel':'Cancelar',
    'Click a nikud to insert it after the cursor. Shortcut: Alt+1–9.':'Clic em nikud para inserir. Atalho: Alt+1–9.',
  },
};

/** Return the translated string for the active language, or the English key if none. */
function t(key) {
  if (_activeLang === 'he' || _activeLang === 'en') return key;
  return (TRANSLATIONS[_activeLang] || {})[key] || key;
}

/** Stamp every .lang-en span with its original English text (run once after DOM ready). */
function stampEnglishOrigins() {
  document.querySelectorAll('.lang-en').forEach(el => {
    if (!el.dataset.enOrig) el.dataset.enOrig = el.textContent.trim();
  });
}

/** Apply translated text to all stamped .lang-en spans for the given language. */
function applyLangOverride(lang) {
  const dict = TRANSLATIONS[lang] || {};
  document.querySelectorAll('.lang-en[data-en-orig]').forEach(el => {
    const key = el.dataset.enOrig;
    el.textContent = dict[key] !== undefined ? dict[key] : key;
  });
}

/** Restore all stamped .lang-en spans back to their original English text. */
function restoreEnglish() {
  document.querySelectorAll('.lang-en[data-en-orig]').forEach(el => {
    el.textContent = el.dataset.enOrig;
  });
}

/* ═══════════════════════════════════════════════════════
   OVERLAY COMMUNICATION
═══════════════════════════════════════════════════════ */

/**
 * Returns the 0-based index of the line the caret is on.
 * Works even when the caret is on a new empty line (after pressing Enter).
 */
function getCursorLineIndex() {
  if (settings.outputMode !== 'livetext') return -1;
  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0) return -1;
  try {
    const range = sel.getRangeAt(0).cloneRange();
    const beforeRange = document.createRange();
    beforeRange.setStart(editor, 0);
    beforeRange.setEnd(range.startContainer, range.startOffset);
    const frag = beforeRange.cloneContents();
    const div  = document.createElement('div');
    div.appendChild(frag);
    const htmlBefore = div.innerHTML;
    const normalised = htmlBefore
      .replace(/<(div|p)[^>]*>/gi, '<br>')
      .replace(/<\/(div|p)>/gi,    '')
      .replace(/^(<br\s*\/?>\s*)+/i, '');
    const lines = normalised.split(/<br\s*\/?>/i);
    let count = Math.max(0, lines.length - 1);
    // When the caret is at offset 0 of a block element (new empty line created by
    // pressing Enter), the beforeRange ends BEFORE that block, so the count is one
    // line short — increment it.
    const container = range.startContainer;
    const nodeName  = container.nodeName;
    if (range.startOffset === 0 && (nodeName === 'DIV' || nodeName === 'P')) {
      count++;
    }
    return count;
  } catch (e) {
    return -1;
  }
}

function buildPayload() {
  const clone = editor.cloneNode(true);

  // Strip any find-highlight marks so they don't appear in the output
  clone.querySelectorAll('mark.lt-find-match').forEach(mark => {
    const parent = mark.parentNode;
    while (mark.firstChild) parent.insertBefore(mark.firstChild, mark);
    mark.remove();
  });
  clone.normalize();

  // Replace marker spans with invisible anchor spans (existing behaviour)
  clone.querySelectorAll('.livetext-marker').forEach(m => {
    const anchor = document.createElement('span');
    anchor.id    = `lt-anchor-${m.dataset.markerId}`;
    anchor.style.cssText = 'display:inline;font-size:0;line-height:0;width:0;height:0;overflow:hidden;';
    m.replaceWith(anchor);
  });

  const cs = getComputedStyle(editor);

  return {
    text:        clone.innerHTML,
    fontFamily:  settings.fontFamily,
    fontSize:    settings.fontSize,
    textColor:   settings.textColor,
    bold:        settings.bold,
    italic:      settings.italic,
    underline:   settings.underline,
    textAlign:   settings.textAlign,
    direction:   settings.direction,
    strokeColor: settings.strokeColor,
    strokeWidth: settings.strokeWidth,
    bgColor:     settings.bgColor,
    bgOpacity:   settings.bgOpacity,
    padding:     settings.padding,
    paddingH:    (settings.paddingH != null ? settings.paddingH : settings.padding),
    maxLines:    settings.maxLines,
    scrollSpeed: settings.scrollSpeed,
    scrollDir:   settings.scrollDir,
    outputMode:  settings.outputMode,
    editorWidth:    editor.clientWidth,
    editorPaddingH: parseFloat(cs.paddingLeft) || 16,
    // AI captions pin the overlay to the newest line (-1 would pin it to the top).
    cursorLineIndex: captionsRunning()
      ? Math.max(0, editor.children.length - 1)
      : getCursorLineIndex()
  };
}

/* ═══════════════════════════════════════════════════════
   VIEWPORT INDICATOR
   Highlights the portion of the editor that is currently
   visible in the output window.
═══════════════════════════════════════════════════════ */

const viewportIndicator = document.getElementById('viewport-indicator');
let _prompterScrollRatio   = 0; // updated via IPC from prompter
let _prompterViewportRatio = 1; // fraction of content visible in one screenful

function updateViewportIndicator() {
  if (!viewportIndicator) return;

  const mode = settings.outputMode;

  if (mode === 'livetext') {
    // Overlay shows the last maxLines lines — highlight bottom portion.
    // Approximate: each "line" is roughly one line-height of the editor.
    const editorRect   = editor.getBoundingClientRect();
    const editorH      = editor.scrollHeight;
    const visibleH     = editor.clientHeight;
    const lineH        = parseFloat(getComputedStyle(editor).lineHeight) || 34;
    const outputLines  = settings.maxLines || 3;
    const outputH      = Math.min(editorH, lineH * outputLines);

    // The output shows content from the bottom of what's been typed.
    // Map that to the editor's visible area.
    const bottomOfContent = editorH - editor.scrollTop;
    const topOfSlice      = bottomOfContent - outputH;

    viewportIndicator.style.display = 'block';
    viewportIndicator.style.top     = `${Math.max(0, topOfSlice - editor.scrollTop)}px`;
    // Recalculate relative to the visible area
    const relTop = editorH - outputH - editor.scrollTop;
    viewportIndicator.style.top    = `${Math.max(0, relTop)}px`;
    viewportIndicator.style.height = `${Math.min(outputH, visibleH)}px`;

  } else if (mode === 'prompter') {
    const editorPanel = document.getElementById('editor-panel');
    const panelRect   = editorPanel.getBoundingClientRect();
    const editorRect  = editor.getBoundingClientRect();
    const zoom        = settings.prompterZoom || 2.0;

    // At higher zoom, less content fits on screen — so the viewport box shrinks.
    // Width and height both scale by 1/zoom relative to the full editor area.
    const w = Math.round(editorRect.width  / zoom);
    const h = Math.round((editorRect.height * (2 / 3)) / zoom);

    // Centre horizontally and vertically within the editor
    const x = Math.round((editorRect.left - panelRect.left) + (editorRect.width - w) / 2);
    const y = Math.round((editorRect.top  - panelRect.top)  + (editorRect.height - h) / 2);

    viewportIndicator.style.display = 'block';
    viewportIndicator.style.left    = `${x}px`;
    viewportIndicator.style.top     = `${y}px`;
    viewportIndicator.style.width   = `${w}px`;
    viewportIndicator.style.height  = `${h}px`;

  } else {
    viewportIndicator.style.display = 'none';
  }
}

/**
 * Draw horizontal "SCREEN N" divider lines in the editor at every maxLines
 * interval, so the operator can see how the content will page in the output.
 */
// ── Auto line-wrap canvas measurement ──────────────────
const _wrapCanvas = document.createElement('canvas');
const _wrapCtx    = _wrapCanvas.getContext('2d');

function _outputTextWidth(text) {
  const weight = settings.bold   ? 'bold'   : 'normal';
  const fstyle = settings.italic ? 'italic' : 'normal';
  _wrapCtx.font = `${fstyle} ${weight} ${settings.fontSize}px "${settings.fontFamily}", serif`;
  return _wrapCtx.measureText(text).width;
}

function _lineMaxWidth() {
  // Wrap point must follow the OUTPUT box width, not the editor's width.
  // Otherwise the editor hard-breaks every line at ~editor width regardless of
  // how wide the actual output window is, leaving huge gaps in a wide output.
  let outW = parseInt(winWidthEl && winWidthEl.value, 10);
  // The legacy #win-width input no longer exists in the HTML. Fall back to
  // the live output mapping width — this is what actually drives the
  // overlay window's size.
  if ((!outW || outW <= 0) && typeof _mapperOutput !== 'undefined' && _mapperOutput && _mapperOutput.width > 0) {
    outW = _mapperOutput.width;
  }
  if (!outW || outW <= 0) {
    // Final fallback: the editor's own width.
    const cs = getComputedStyle(editor);
    return editor.clientWidth
         - (parseFloat(cs.paddingLeft)  || 16)
         - (parseFloat(cs.paddingRight) || 16);
  }
  const ph = (settings.paddingH != null ? settings.paddingH : settings.padding) || 0;
  // Subtract horizontal padding on both sides + a small safety margin so we
  // break a hair earlier than the output's own soft-wrap point.
  return Math.max(40, outW - ph * 2 - 4);
}

/**
 * Re-flow the whole editor against the current output box width.
 * 1. Merges any consecutive blocks that were created by autoWrapEditorLine
 *    (they're tagged with data-auto-wrap="1") back into their parent.
 * 2. Re-runs autoWrap-style splitting on every block so each block fits the
 *    new output width.
 */
function rewrapAllEditorLines() {
  if (settings.outputMode !== 'livetext') return;
  if (!editor) return;

  // 1. Collapse auto-wrapped continuation blocks back into the previous block
  const blocks = Array.from(editor.children);
  for (const b of blocks) {
    if (!b || !b.dataset || b.dataset.autoWrap !== '1') continue;
    const prev = b.previousElementSibling;
    if (!prev) { delete b.dataset.autoWrap; continue; }
    // Append a space then the block's children to the previous block.
    if (prev.lastChild && prev.lastChild.nodeType === Node.TEXT_NODE) {
      prev.lastChild.textContent = prev.lastChild.textContent.replace(/\s+$/, '') + ' ';
    } else {
      prev.appendChild(document.createTextNode(' '));
    }
    while (b.firstChild) prev.appendChild(b.firstChild);
    b.remove();
  }

  // 2. For each remaining block, repeatedly split tail until it fits.
  const maxW = _lineMaxWidth();
  if (maxW <= 0) return;
  let block = editor.firstElementChild;
  while (block) {
    let next = block.nextElementSibling;
    let lastLen = -1;
    // Cap iterations relative to text length so very long paragraphs (5000+
    // chars at small box widths) still split fully. The previous fixed cap
    // of 200 silently bailed out partway through long imported paragraphs,
    // leaving the tail as one giant block that paged as a single line.
    const txtLen0 = (block.textContent || '').length;
    const maxIter = Math.max(500, txtLen0);
    let safety = 0;
    while (_outputTextWidth(block.textContent || '') > maxW && safety++ < maxIter) {
      const text = block.textContent || '';
      // Guarantee progress: if the previous iteration didn't shrink the block,
      // bail out instead of looping forever.
      if (text.length === lastLen) break;
      lastLen = text.length;

      let lo = 0, hi = text.length;
      while (lo < hi - 1) {
        const mid = (lo + hi) >> 1;
        if (_outputTextWidth(text.slice(0, mid)) <= maxW) lo = mid; else hi = mid;
      }
      // lo = max chars that fit. Try to back off to a word boundary.
      let breakAt = lo;
      for (let i = lo; i > 0; i--) {
        if (text[i - 1] === ' ' || text[i - 1] === '\u00a0') { breakAt = i; break; }
      }
      // Never give up on splitting: force progress even when no space found
      // and even when the binary search returns 0 (degenerate metric case).
      if (breakAt <= 0) breakAt = Math.max(1, lo);
      if (breakAt >= text.length) breakAt = text.length - 1;
      if (breakAt <= 0) break;

      const walk = document.createTreeWalker(block, NodeFilter.SHOW_TEXT, null);
      let seen = 0, splitNode = null, splitOff = 0;
      while (walk.nextNode()) {
        const n = walk.currentNode;
        if (seen + n.length >= breakAt) {
          const markerAncestor = n.parentNode && n.parentNode.closest && n.parentNode.closest('.livetext-marker');
          if (markerAncestor) {
            splitNode = markerAncestor.parentNode;
            let idx = 0;
            for (let c = splitNode.firstChild; c && c !== markerAncestor; c = c.nextSibling) idx++;
            splitOff = idx + 1;
            break;
          }
          splitNode = n; splitOff = breakAt - seen; break;
        }
        seen += n.length;
      }
      if (!splitNode) break;

      const r = document.createRange();
      r.setStart(splitNode, splitOff);
      r.setEnd(block, block.childNodes.length);
      const frag = r.extractContents();
      if (frag.firstChild && frag.firstChild.nodeType === Node.TEXT_NODE) {
        frag.firstChild.textContent = frag.firstChild.textContent.replace(/^[\s\u200B]+/, '');
      }
      const nb = document.createElement('div');
      nb.appendChild(frag);
      if (!nb.textContent) nb.innerHTML = '<br>';
      nb.dataset.autoWrap = '1';
      block.after(nb);
      block = nb; // continue splitting the tail
    }
    block = next;
  }

  if (liveMode) sendOverlay();
  broadcastToEditWindow();
}

/**
 * If the block containing the caret is wider than the output box,
 * split it at the last word boundary so each editor line = one output line.
 */
function autoWrapEditorLine() {
  if (settings.outputMode !== 'livetext') return;
  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0) return;

  const range = sel.getRangeAt(0);

  // Find the direct-child block of the editor that contains the caret
  let block = range.startContainer;
  while (block && block.parentNode !== editor) block = block.parentNode;

  // If no block wrapper yet (first line, plain text node), wrap it
  if (block && block.nodeType === Node.TEXT_NODE && block.parentNode === editor) {
    const wrapper = document.createElement('div');
    editor.insertBefore(wrapper, block);
    wrapper.appendChild(block);
    block = wrapper;
  }

  if (!block || block === editor || block.nodeType !== Node.ELEMENT_NODE) return;

  const maxW = _lineMaxWidth();
  const text = block.textContent;
  if (!text || _outputTextWidth(text) <= maxW) return;

  // Binary search: find how many characters fit within maxW
  let lo = 0, hi = text.length;
  while (lo < hi - 1) {
    const mid = (lo + hi) >> 1;
    if (_outputTextWidth(text.slice(0, mid)) <= maxW) lo = mid; else hi = mid;
  }

  // Find last word-boundary at or before lo
  let breakAt = lo;
  for (let i = lo; i > 0; i--) {
    if (text[i - 1] === ' ' || text[i - 1] === '\u00a0') { breakAt = i; break; }
  }
  if (breakAt === 0) breakAt = lo; // no space found — hard break

  // Locate the exact DOM node and offset for the break point.
  // CRITICAL: skip text nodes that live inside a `.livetext-marker` span — if
  // the binary search lands inside a marker's text we'd split the marker DOM
  // node into two halves with duplicate data-marker-id, which corrupts the
  // jump-to-marker line mapping. Treat the marker as one indivisible unit:
  // when a break would fall inside it, push the break to AFTER the marker.
  const walk = document.createTreeWalker(block, NodeFilter.SHOW_TEXT, null);
  let seen = 0, splitNode = null, splitOff = 0;
  while (walk.nextNode()) {
    const n = walk.currentNode;
    if (seen + n.length >= breakAt) {
      const markerAncestor = n.parentNode && n.parentNode.closest && n.parentNode.closest('.livetext-marker');
      if (markerAncestor) {
        // Skip past the entire marker — set break to position AFTER it.
        splitNode = markerAncestor.parentNode;
        let idx = 0;
        for (let c = splitNode.firstChild; c && c !== markerAncestor; c = c.nextSibling) idx++;
        splitOff = idx + 1;
        // Convert into a node+offset reference compatible with Range.setStart
        // (parent + childOffset is valid for setStart/setEnd).
        // We mark this by keeping splitNode as the parent element here.
        break;
      }
      splitNode = n; splitOff = breakAt - seen; break;
    }
    seen += n.length;
  }
  if (!splitNode) return;

  // Extract everything from breakAt to end of block, preserving inline markup
  const extractRange = document.createRange();
  extractRange.setStart(splitNode, splitOff);
  extractRange.setEnd(block, block.childNodes.length);
  const frag = extractRange.extractContents();

  // Trim leading whitespace from the extracted fragment
  if (frag.firstChild && frag.firstChild.nodeType === Node.TEXT_NODE) {
    frag.firstChild.textContent = frag.firstChild.textContent.replace(/^[\s\u200B]+/, '');
  }

  // Build the new block and insert it after the current one
  const newBlock = document.createElement('div');
  newBlock.appendChild(frag);
  if (!newBlock.textContent) newBlock.innerHTML = '<br>';
  // Mark this as an auto-wrap so a future width change can merge it back.
  newBlock.dataset.autoWrap = '1';
  block.after(newBlock);

  // Move caret to end of the new block
  const newRange = document.createRange();
  newRange.selectNodeContents(newBlock);
  newRange.collapse(false);
  sel.removeAllRanges();
  sel.addRange(newRange);
}

function sendOverlay() {
  // AI captions' Hide holds the output blank until Hide is pressed again.
  if (aiLoaded() && LtAi.isHidden()) {
    window.electronAPI.sendOverlay({ ...buildPayload(), text: '' });
    return;
  }
  // If we're in browse mode (page navigation), keep showing the current page
  // instead of snapping back to the live cursor position.
  if (settings.outputMode === 'livetext' && livePageIndex >= 0) {
    showLivePage(livePageIndex);
    return;
  }
  window.electronAPI.sendOverlay(buildPayload());
  updateViewportIndicator();
}

function broadcastToEditWindow() {
  if (_suppressEditBroadcast) return;
  if (!window.electronAPI || !window.electronAPI.broadcastEdit) return;
  const source = settings.outputMode === 'prompter' ? virtualDoc : editor;
  const bcastClone = source.cloneNode(true);
  bcastClone.querySelectorAll('mark.lt-find-match').forEach(mark => {
    const parent = mark.parentNode;
    while (mark.firstChild) parent.insertBefore(mark.firstChild, mark);
    mark.remove();
  });
  bcastClone.normalize();
  window.electronAPI.broadcastEdit({
    html:      bcastClone.innerHTML,
    direction: source.dir || 'rtl'
  });
}

function pushToOutput() {
  if (captionsRunning()) return; // AI captions go out and are logged phrase by phrase
  sendOverlay();
  appendToLog();
}

/* ═══════════════════════════════════════════════════════
   SESSION LOG
═══════════════════════════════════════════════════════ */

function appendToLog() {
  const plain = (editor.innerText || '').replace(/\s+/g, ' ').trim();
  if (!plain) return;
  addLogEntry(plain);
}

/** Write one "[HH:MM:SS] <plain>" session-log entry (also used by AI captions). */
function addLogEntry(plain) {
  const now = new Date();
  const ts  = [now.getHours(), now.getMinutes(), now.getSeconds()]
    .map(n => String(n).padStart(2, '0')).join(':');
  const entry = `[${ts}] ${plain}`;

  sessionLog.push(entry);

  const div = document.createElement('div');
  div.className = 'log-entry';
  div.textContent = entry;
  sessionLogEl.appendChild(div);
  sessionLogEl.scrollTop = sessionLogEl.scrollHeight;

  logCountEl.innerHTML = `<span class="lang-he">${sessionLog.length} רשומות</span><span class="lang-en">${sessionLog.length} ${t('entries')}</span>`;
  saveLogEntry(entry);
}

/** The journal file (main.js, Documents\LiveText\Journal) gets every entry too, so it outlives the app. */
function saveLogEntry(entry) {
  if (!window.electronAPI || !window.electronAPI.journalAppend) return;
  window.electronAPI.journalAppend(entry).then(showJournalFile, (err) => showJournalFile({ ok: false, error: err && err.message }));
}

function showJournalFile(res) {
  const ok = !!(res && res.ok);
  logFileWarnEl.hidden = ok;
  logFileWarnEl.title  = ok ? '' : `The Session Log could not be written to a file: ${(res && res.error) || ''}`;
  if (ok) sessionLogHeaderEl.title = `Also saved as you go / נשמר גם לקובץ: ${res.path}`;
}

/* ═══════════════════════════════════════════════════════
   SCROLL CARET INTO VIEW
   contenteditable doesn't reliably scroll its container
   when the cursor moves to a wrapped line below the
   visible area. We do it manually after every input.
═══════════════════════════════════════════════════════ */

/* ═══════════════════════════════════════════════════════
   CARET VISIBILITY + AUTO-TRIM FROM TOP
   Single rAF handles both jobs to avoid race conditions:
   1. If content overflows, remove oldest lines from the top
      until it fits, restore caret, then scroll to bottom.
   2. Otherwise just nudge scrollTop so the caret is visible.
═══════════════════════════════════════════════════════ */

function ensureCaretVisible() {
  if (document.activeElement !== editor) return;

  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0) return;

  const range = sel.getRangeAt(0);
  const rects = range.getClientRects();

  // Use the last rect if collapsed/multi-line, otherwise the bounding rect
  let caretRect = rects.length > 0 ? rects[rects.length - 1] : range.getBoundingClientRect();

  // If the rect is degenerate (collapsed caret in an empty element),
  // fall back — no scrolling needed.
  if (caretRect.top === 0 && caretRect.bottom === 0) return;

  const editorRect = editor.getBoundingClientRect();
  const margin     = 40;

  if (caretRect.top < editorRect.top + margin) {
    editor.scrollTop -= (editorRect.top + margin - caretRect.top);
  } else if (caretRect.bottom > editorRect.bottom - margin) {
    editor.scrollTop += (caretRect.bottom - (editorRect.bottom - margin));
  }
}

/* ═══════════════════════════════════════════════════════
   FORMATTING (B / I / U)
   Shared handler for both toolbar and settings panel buttons.
═══════════════════════════════════════════════════════ */

function toggleFormat(command) {
  editor.focus();
  document.execCommand(command);
  syncFormatState();
  if (liveMode) sendOverlay();
}

function syncFormatState() {
  settings.bold      = document.queryCommandState('bold');
  settings.italic    = document.queryCommandState('italic');
  settings.underline = document.queryCommandState('underline');

  btnBold.classList.toggle('active',           settings.bold);
  btnItalic.classList.toggle('active',         settings.italic);
  btnUnderline.classList.toggle('active',      settings.underline);
  settingsBold.classList.toggle('active',      settings.bold);
  settingsItalic.classList.toggle('active',    settings.italic);
  settingsUnderline.classList.toggle('active', settings.underline);
}

/* ═══════════════════════════════════════════════════════
   PASTE / IMPORT SANITISERS
   Word and other rich-text sources include inline styles
   (font-size, line-height, font-family, margins) that
   override LiveText's typography settings. We strip those
   so imported text always honours the size/font controls.
═══════════════════════════════════════════════════════ */

// Tags allowed to survive import / rich paste (everything else is unwrapped or dropped)
const ALLOWED_TAGS = new Set(['P','BR','B','STRONG','I','EM','U','SPAN','DIV','H1','H2','H3','H4','H5','H6']);

// Strip every attribute except those we explicitly allow. This removes
// `style`, `class`, `lang`, `font-face` markers, MS-Word `mso-*` attrs, etc.
function sanitizeImportedHTML(html) {
  if (!html) return '';
  const tmp = document.createElement('div');
  tmp.innerHTML = html;

  // Remove obvious junk Word emits
  tmp.querySelectorAll('style, script, meta, link, title').forEach(n => n.remove());
  // Word emits namespaced elements like <o:p>, <w:*>. querySelectorAll can't
  // match them via CSS, so walk all elements and drop any with a colon in the
  // tag name (unwrapping their children).
  tmp.querySelectorAll('*').forEach(n => {
    if (n.tagName && n.tagName.includes(':')) {
      while (n.firstChild) n.parentNode.insertBefore(n.firstChild, n);
      n.remove();
    }
  });

  const walk = (node) => {
    // Walk children first (we may unwrap during traversal)
    [...node.children].forEach(walk);

    if (!ALLOWED_TAGS.has(node.tagName)) {
      // Replace disallowed element with its children
      while (node.firstChild) node.parentNode.insertBefore(node.firstChild, node);
      node.remove();
      return;
    }
    // Drop every attribute (style, class, lang, dir, etc.).
    // We re-apply direction/alignment globally via the editor settings.
    [...node.attributes].forEach(a => node.removeAttribute(a.name));
    // Convert headings to plain paragraphs so they don't get default sizes
    if (/^H[1-6]$/.test(node.tagName)) {
      const p = document.createElement('p');
      while (node.firstChild) p.appendChild(node.firstChild);
      node.replaceWith(p);
    }
  };
  [...tmp.children].forEach(walk);

  // Remove empty paragraphs that have nothing but whitespace / nbsp
  tmp.querySelectorAll('p').forEach(p => {
    const txt = (p.textContent || '').replace(/\u00A0/g, ' ').trim();
    if (!txt && !p.querySelector('br')) p.remove();
  });

  return tmp.innerHTML;
}

// Build a DocumentFragment from a paste event. Prefers HTML when available
// (so bold/italic survive), but always strips inline styles so font-size
// controls keep working. Falls back to plain text for non-rich sources.
function buildPastedFragment(html, plain) {
  let cleanHtml = '';
  if (html && html.trim()) {
    cleanHtml = sanitizeImportedHTML(html);
  }
  const tmp = document.createElement('div');
  if (cleanHtml) {
    tmp.innerHTML = cleanHtml;
  } else if (plain) {
    // Collapse 3+ consecutive newlines to a paragraph break, then split on
    // single newlines (each becomes its own line — no extra blank lines).
    const normalised = plain.replace(/\r\n/g, '\n').replace(/\n{3,}/g, '\n\n');
    const lines = normalised.split('\n');
    lines.forEach((line, i) => {
      if (line) tmp.appendChild(document.createTextNode(line));
      if (i < lines.length - 1) tmp.appendChild(document.createElement('br'));
    });
  } else {
    return null;
  }
  const frag = document.createDocumentFragment();
  while (tmp.firstChild) frag.appendChild(tmp.firstChild);
  return frag;
}

/* ═══════════════════════════════════════════════════════
   EDITOR EVENT LISTENERS
═══════════════════════════════════════════════════════ */

// Intercept paste: strip formatting but keep paragraph structure (empty lines)
// so pasted content from Word / other apps shows line gaps correctly.
editor.addEventListener('paste', (e) => {
  e.preventDefault();
  const cd = e.clipboardData || window.clipboardData;
  if (!cd) return;
  const html  = cd.getData('text/html');
  const plain = cd.getData('text/plain');
  const frag  = buildPastedFragment(html, plain);
  if (!frag) return;
  const sel   = window.getSelection();
  if (!sel.rangeCount) return;
  const range = sel.getRangeAt(0);
  range.deleteContents();
  range.insertNode(frag);
  // Move cursor to end of inserted content
  range.collapse(false);
  sel.removeAllRanges();
  sel.addRange(range);
  // Trigger update
  editor.dispatchEvent(new Event('input', { bubbles: true }));
});

editor.addEventListener('input', () => {
  if (_findHighlighting) return; // avoid re-entrant find loop
  // Reset page navigation on new typing
  livePageIndex = -1;
  updateNavUI();
  autoWrapEditorLine(); // enforce one-line-per-block at output box width
  if (liveMode) sendOverlay();
  broadcastToEditWindow();
  ensureCaretVisible();
  // Re-run find if the bar is open
  if (findBarEl && findBarEl.style.display !== 'none') {
    runFind(findInputEl.value);
  }
});

editor.addEventListener('keydown', (e) => {
  // Arrow keys and navigation keys must always reach the browser untouched.
  // Defer the visibility check so it runs AFTER the browser has moved the caret.
  if (['ArrowUp','ArrowDown','ArrowLeft','ArrowRight','Home','End','PageUp','PageDown'].includes(e.key)) {
    requestAnimationFrame(ensureCaretVisible);
    return;
  }
  // Ctrl+B/I/U formatting — always handled here (not rebindable)
  if (LtMacKeys.modKey(e) && e.key === 'b') { e.preventDefault(); toggleFormat('bold');      return; }
  if (LtMacKeys.modKey(e) && e.key === 'i') { e.preventDefault(); toggleFormat('italic');    return; }
  if (LtMacKeys.modKey(e) && e.key === 'u') { e.preventDefault(); toggleFormat('underline'); return; }
  if (LtMacKeys.modKey(e) && e.key === 'f') { e.preventDefault(); openFind();               return; }
});

// Sync format state when selection changes (e.g. user selects bold text)
editor.addEventListener('keyup',   syncFormatState);
editor.addEventListener('mouseup', syncFormatState);

editor.addEventListener('click',   () => requestAnimationFrame(ensureCaretVisible));
editor.addEventListener('focus',   () => requestAnimationFrame(ensureCaretVisible));
editor.addEventListener('paste',   () => requestAnimationFrame(ensureCaretVisible));

/* ═══════════════════════════════════════════════════════
   TOOLBAR BUTTONS
═══════════════════════════════════════════════════════ */

btnBold.addEventListener('click',      () => toggleFormat('bold'));
btnItalic.addEventListener('click',    () => toggleFormat('italic'));
btnUnderline.addEventListener('click', () => toggleFormat('underline'));

function applyDirection(dir) {
  const isRtl = dir === 'rtl';
  settings.direction = dir;

  // Default natural alignment for the chosen direction
  settings.textAlign = isRtl ? 'right' : 'left';

  // Apply to the contenteditable surfaces. Setting BOTH the attribute and
  // the inline style is required: child <div>s created by contenteditable
  // can carry their own direction, and only style.direction inherits down.
  [editor, prompterInlineEditor, virtualDoc].forEach(el => {
    if (!el) return;
    el.setAttribute('dir', dir);
    el.style.direction = dir;
    el.style.textAlign = settings.textAlign;
    // Strip any per-block dir attributes left over from previous typing.
    el.querySelectorAll('[dir]').forEach(child => child.removeAttribute('dir'));
  });

  // Reflect state in the toolbar buttons
  btnRtl.classList.toggle('active', isRtl);
  btnLtr.classList.toggle('active', !isRtl);
  document.querySelectorAll('.align-btn').forEach(b =>
    b.classList.toggle('active', b.dataset.align === settings.textAlign));

  sendOverlay();
  if (settings.outputMode === 'prompter' &&
      window.electronAPI && window.electronAPI.sendPrompterSync) {
    try { window.electronAPI.sendPrompterSync(buildPrompterPayload()); } catch (_) {}
  }
  if (typeof renderEditorPreview === 'function') renderEditorPreview();
}

btnRtl.addEventListener('click', () => applyDirection('rtl'));
btnLtr.addEventListener('click', () => applyDirection('ltr'));

// Send a blank overlay — hides the output without changing the editor
function clearDisplay() {
  // During AI, Hide holds the output blank until it is pressed again (new words would undo it).
  if (captionsRunning()) { LtAi.toggleHidden(); return; }
  window.electronAPI.sendOverlay({ ...buildPayload(), text: '' });
}

btnClear.addEventListener('click', () => {
  if (captionsRunning()) { LtAi.clear(); return; }
  if (settings.outputMode === 'prompter') {
    _virtualContent = '';
    virtualDoc.innerHTML = '';
    if (prompterInlineEditor) prompterInlineEditor.innerHTML = '';
    renderEditorPreview();
  } else {
    editor.innerHTML = '';
    sendOverlay();
  }
});

btnClearDisplay.addEventListener('click', clearDisplay);

btnPush.addEventListener('click', pushToOutput);

// Page navigation buttons
btnNavPrev.addEventListener('click', retreatLivePage);
btnNavNext.addEventListener('click', advanceLivePage);
btnNavLive.addEventListener('click', () => { livePageIndex = -1; sendOverlay(); updateNavUI(); });

liveModeCb && (liveModeCb.checked = true);   // reflect default in UI

if (liveModeCb) liveModeCb.addEventListener('change', () => {
  liveMode = liveModeCb.checked;
  if (liveMode) sendOverlay();
});

/* ═══════════════════════════════════════════════════════
   SETTINGS PANEL – FORMAT TOGGLES (mirror toolbar)
═══════════════════════════════════════════════════════ */

settingsBold.addEventListener('click',      () => toggleFormat('bold'));
settingsItalic.addEventListener('click',    () => toggleFormat('italic'));
settingsUnderline.addEventListener('click', () => toggleFormat('underline'));

/* ═══════════════════════════════════════════════════════
   SETTINGS PANEL – TYPOGRAPHY
═══════════════════════════════════════════════════════ */

fontFamilyEl.addEventListener('change', () => {
  settings.fontFamily = fontFamilyEl.value;
  editor.style.fontFamily = `'${settings.fontFamily}', serif`;
  if (settings.outputMode === 'prompter') syncEditorToPrompterStyle();
  sendOverlay();
  if (settings.outputMode === 'prompter') {
    window.electronAPI.sendPrompterSync(buildPrompterPayload());
  }
});

function syncFontSize(value) {
  const v = Math.min(200, Math.max(12, parseInt(value, 10) || 48));
  settings.fontSize    = v;
  fontSizeNum.value    = v;
  fontSizeSlider.value = v;
  fontSizeVal.textContent = v;
  if (settings.outputMode === 'prompter') syncEditorToPrompterStyle();
  sendOverlay();
  if (settings.outputMode === 'prompter') {
    window.electronAPI.sendPrompterSync(buildPrompterPayload());
  }
}
fontSizeNum.addEventListener('input',    () => syncFontSize(fontSizeNum.value));
fontSizeSlider.addEventListener('input', () => syncFontSize(fontSizeSlider.value));

textColorEl.addEventListener('input', () => {
  settings.textColor = textColorEl.value;
  if (settings.outputMode === 'prompter') syncEditorToPrompterStyle();
  sendOverlay();
});

// Alignment buttons
document.querySelectorAll('.align-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    settings.textAlign = btn.dataset.align;
    document.querySelectorAll('.align-btn').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    if (settings.outputMode === 'prompter') syncEditorToPrompterStyle();
    sendOverlay();
    // Force immediate prompter resync if active
    if (settings.outputMode === 'prompter') {
      window.electronAPI.sendPrompterSync(buildPrompterPayload());
    }
  });
});

/* ═══════════════════════════════════════════════════════
   SETTINGS PANEL – STROKE
═══════════════════════════════════════════════════════ */

strokeColorEl.addEventListener('input', () => {
  settings.strokeColor = strokeColorEl.value;
  sendOverlay();
});

strokeWidthEl.addEventListener('input', () => {
  settings.strokeWidth = parseFloat(strokeWidthEl.value);
  strokeWidthVal.textContent = strokeWidthEl.value;
  sendOverlay();
});

/* ═══════════════════════════════════════════════════════
   SETTINGS PANEL – BACKGROUND
═══════════════════════════════════════════════════════ */

bgColorEl.addEventListener('input', () => {
  settings.bgColor = bgColorEl.value;
  if (settings.outputMode === 'prompter') syncEditorToPrompterStyle();
  sendOverlay();
});

bgOpacityEl.addEventListener('input', () => {
  settings.bgOpacity = parseInt(bgOpacityEl.value, 10);
  bgOpacityVal.textContent = bgOpacityEl.value;
  sendOverlay();
});

paddingEl.addEventListener('input', () => {
  settings.padding = parseInt(paddingEl.value, 10);
  paddingVal.textContent = paddingEl.value;
  sendOverlay();
});

if (paddingHEl) {
  paddingHEl.addEventListener('input', () => {
    settings.paddingH = parseInt(paddingHEl.value, 10) || 0;
    if (paddingHVal) paddingHVal.textContent = paddingHEl.value;
    sendOverlay();
    // Re-flow editor since the available output width changed.
    rewrapAllEditorLines();
    // Push to prompter immediately too
    if (settings.outputMode === 'prompter' && window.electronAPI && window.electronAPI.sendPrompterSync) {
      try { window.electronAPI.sendPrompterSync(buildPrompterPayload()); } catch (_) {}
    }
  });
}

/* ═══════════════════════════════════════════════════════
   SETTINGS PANEL – MAX LINES
═══════════════════════════════════════════════════════ */

maxLinesEl.addEventListener('input', () => {
  settings.maxLines = Math.max(1, parseInt(maxLinesEl.value, 10) || 3);
  sendOverlay();
});

/* ═══════════════════════════════════════════════════════
   SETTINGS PANEL – POSITION
═══════════════════════════════════════════════════════ */

if (btnApplyPos) btnApplyPos.addEventListener('click', () => {
  const px = parseInt(winXEl ? winXEl.value : 0,      10);
  const py = parseInt(winYEl ? winYEl.value : 0,      10);
  const pw = parseInt(winWidthEl ? winWidthEl.value : 800, 10);
  const ph = parseInt(winHeightEl ? winHeightEl.value : 200, 10);
  window.electronAPI.repositionOutput({
    x:      isNaN(px) ? 0   : px,
    y:      isNaN(py) ? 0   : py,
    width:  isNaN(pw) || pw < 1 ? 800 : pw,
    height: isNaN(ph) || ph < 1 ? 200 : ph
  });
  // Re-flow the editor for the new output width.
  rewrapAllEditorLines();
});

const btnReadPos = document.getElementById('btn-read-pos');
if (btnReadPos) {
  btnReadPos.addEventListener('click', async () => {
    try {
      const b = await window.electronAPI.getOutputBounds();
      if (b) {
        winXEl.value      = b.x;
        winYEl.value      = b.y;
        winWidthEl.value  = b.width;
        winHeightEl.value = b.height;
      }
    } catch (_) {}
  });
}

if (displaySelect) displaySelect.addEventListener('change', () => {
  if (!displaySelect.value) return;
  try {
    const displays = JSON.parse(displaySelect.dataset.displays || '[]');
    const d = displays.find(x => String(x.id) === displaySelect.value);
    if (d) {
      if (winXEl) winXEl.value = d.bounds.x;
      if (winYEl) winYEl.value = d.bounds.y;
    }
  } catch (_) { /* ignore */ }
});

async function loadDisplays() {
  try {
    const displays = await window.electronAPI.getDisplays();
    if (displaySelect) {
      displaySelect.dataset.displays = JSON.stringify(displays);
      displaySelect.innerHTML = '<option value="">Select display…</option>';
      displays.forEach(d => {
        const opt = document.createElement('option');
        opt.value       = d.id;
        opt.textContent = d.label;
        displaySelect.appendChild(opt);
      });
    }

    // Also populate the prompter display picker
    const pds = document.getElementById('prompter-display-select');
    if (pds) {
      pds.innerHTML = '<option value="">Default</option>';
      displays.forEach(d => {
        const opt = document.createElement('option');
        opt.value       = d.id;
        opt.textContent = d.label;
        pds.appendChild(opt);
      });
    }
  } catch (err) {
    console.error('[loadDisplays]', err);
  }
}

/* ═══════════════════════════════════════════════════════
   DISPLAY MAPPER
   Visual canvas showing all displays with a draggable
   output rectangle. Live-syncs to the actual output window.
═══════════════════════════════════════════════════════ */

const mapperCanvas       = document.getElementById('mapper-canvas');
const mapperReadoutXY    = document.getElementById('mapper-xy');
const mapperReadoutWH    = document.getElementById('mapper-wh');
const mapperPresetsStrip = document.getElementById('mapper-presets-strip');

let _mapperDisplays  = [];
let _mapperScale     = 1;
let _mapperOriginX   = 0;
let _mapperOriginY   = 0;
let _mapperOutput    = { x: 100, y: 800, width: 800, height: 200 };
let _mapperRect      = null; // DOM node for the draggable rect

async function initMapper() {
  try {
    _mapperDisplays = await window.electronAPI.getDisplays();
    renderMapper();
    renderMapperPresets();
    maybeAutoRestorePreset();
  } catch (err) {
    console.error('[initMapper]', err);
  }
}

function renderMapper() {
  if (!mapperCanvas) return;
  mapperCanvas.innerHTML = '';

  if (_mapperDisplays.length === 0) return;

  // Compute bounding box of all displays in real coords
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  _mapperDisplays.forEach(d => {
    minX = Math.min(minX, d.bounds.x);
    minY = Math.min(minY, d.bounds.y);
    maxX = Math.max(maxX, d.bounds.x + d.bounds.width);
    maxY = Math.max(maxY, d.bounds.y + d.bounds.height);
  });

  const canvasW = mapperCanvas.clientWidth;
  const canvasH = mapperCanvas.clientHeight;
  const pad     = 10;

  const scaleX = (canvasW - pad * 2) / (maxX - minX);
  const scaleY = (canvasH - pad * 2) / (maxY - minY);
  _mapperScale   = Math.min(scaleX, scaleY);
  _mapperOriginX = minX;
  _mapperOriginY = minY;

  const offsetX = pad + (canvasW - pad * 2 - (maxX - minX) * _mapperScale) / 2;
  const offsetY = pad + (canvasH - pad * 2 - (maxY - minY) * _mapperScale) / 2;

  _mapperDisplays.forEach((d, idx) => {
    const el = document.createElement('div');
    el.className = 'mapper-display' + (d.primary ? ' primary' : '');
    el.style.left   = `${offsetX + (d.bounds.x - minX) * _mapperScale}px`;
    el.style.top    = `${offsetY + (d.bounds.y - minY) * _mapperScale}px`;
    el.style.width  = `${d.bounds.width  * _mapperScale}px`;
    el.style.height = `${d.bounds.height * _mapperScale}px`;

    const label = document.createElement('div');
    label.className = 'mapper-display-label';
    label.textContent = `${idx + 1}  ${d.bounds.width}×${d.bounds.height}`;
    el.appendChild(label);

    mapperCanvas.appendChild(el);
  });

  // Draggable output rectangle
  _mapperRect = document.createElement('div');
  _mapperRect.className = 'mapper-output-rect';
  ['nw','ne','sw','se','n','s','w','e'].forEach(h => {
    const handle = document.createElement('div');
    handle.className = `handle ${h}`;
    handle.dataset.handle = h;
    _mapperRect.appendChild(handle);
  });
  mapperCanvas.appendChild(_mapperRect);
  _mapperCanvasOffset = { x: offsetX, y: offsetY };

  applyOutputToMapperRect();
  attachMapperDrag();
}

let _mapperCanvasOffset = { x: 0, y: 0 };

function realToCanvas(x, y) {
  return {
    x: _mapperCanvasOffset.x + (x - _mapperOriginX) * _mapperScale,
    y: _mapperCanvasOffset.y + (y - _mapperOriginY) * _mapperScale
  };
}
function canvasToReal(x, y) {
  return {
    x: (x - _mapperCanvasOffset.x) / _mapperScale + _mapperOriginX,
    y: (y - _mapperCanvasOffset.y) / _mapperScale + _mapperOriginY
  };
}

function applyOutputToMapperRect() {
  if (!_mapperRect) return;
  const p = realToCanvas(_mapperOutput.x, _mapperOutput.y);
  _mapperRect.style.left   = `${p.x}px`;
  _mapperRect.style.top    = `${p.y}px`;
  _mapperRect.style.width  = `${_mapperOutput.width  * _mapperScale}px`;
  _mapperRect.style.height = `${_mapperOutput.height * _mapperScale}px`;
  updateReadout();
  // Sync numeric fields
  if (winXEl)      winXEl.value      = Math.round(_mapperOutput.x);
  if (winYEl)      winYEl.value      = Math.round(_mapperOutput.y);
  if (winWidthEl)  winWidthEl.value  = Math.round(_mapperOutput.width);
  if (winHeightEl) winHeightEl.value = Math.round(_mapperOutput.height);
}

function updateReadout() {
  if (mapperReadoutXY) mapperReadoutXY.textContent = `${Math.round(_mapperOutput.x)}, ${Math.round(_mapperOutput.y)}`;
  if (mapperReadoutWH) mapperReadoutWH.textContent = `${Math.round(_mapperOutput.width)} × ${Math.round(_mapperOutput.height)}`;
}

function applyOutputToElectron() {
  window.electronAPI.repositionOutput({
    x:      Math.round(_mapperOutput.x),
    y:      Math.round(_mapperOutput.y),
    width:  Math.round(_mapperOutput.width),
    height: Math.round(_mapperOutput.height)
  });
}

function attachMapperDrag() {
  if (!_mapperRect) return;
  let dragging = null;
  let startMouse = null;
  let startOutput = null;

  _mapperRect.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    e.stopPropagation();
    const handle = e.target.closest('.handle');
    dragging = handle ? handle.dataset.handle : 'move';
    startMouse  = { x: e.clientX, y: e.clientY };
    startOutput = { ..._mapperOutput };
    _mapperRect.setPointerCapture(e.pointerId);
  });

  _mapperRect.addEventListener('pointermove', (e) => {
    if (!dragging) return;
    const dx = (e.clientX - startMouse.x) / _mapperScale;
    const dy = (e.clientY - startMouse.y) / _mapperScale;

    if (dragging === 'move') {
      _mapperOutput.x = startOutput.x + dx;
      _mapperOutput.y = startOutput.y + dy;
    } else {
      // Resize via handle
      const h = dragging;
      if (h.includes('n')) { _mapperOutput.y = startOutput.y + dy; _mapperOutput.height = startOutput.height - dy; }
      if (h.includes('s')) { _mapperOutput.height = startOutput.height + dy; }
      if (h.includes('w')) { _mapperOutput.x = startOutput.x + dx; _mapperOutput.width  = startOutput.width  - dx; }
      if (h.includes('e')) { _mapperOutput.width  = startOutput.width  + dx; }
      // Clamp minimum size
      if (_mapperOutput.width  < 50) _mapperOutput.width  = 50;
      if (_mapperOutput.height < 30) _mapperOutput.height = 30;
    }

    applyOutputToMapperRect();
    applyOutputToElectron(); // live sync to real output window
  });

  _mapperRect.addEventListener('pointerup', (e) => {
    dragging = null;
    _mapperRect.releasePointerCapture(e.pointerId);
  });
}

/* ── Quick action buttons ──────────────────────── */
document.querySelectorAll('.mapper-quick-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    // Use the display currently selected in the dropdown, else primary
    let target = null;
    if (displaySelect && displaySelect.value) {
      try {
        const displays = JSON.parse(displaySelect.dataset.displays || '[]');
        target = displays.find(x => String(x.id) === displaySelect.value);
      } catch (_) {}
    }
    if (!target) target = _mapperDisplays.find(d => d.primary) || _mapperDisplays[0];
    if (!target) return;
    const b = target.bounds;
    switch (btn.dataset.quick) {
      case 'fullscreen':
        _mapperOutput = { x: b.x, y: b.y, width: b.width, height: b.height };
        break;
      case 'lowerThird':
        _mapperOutput = {
          x: b.x + b.width * 0.1,
          y: b.y + b.height * 0.72,
          width:  b.width * 0.8,
          height: b.height * 0.2
        };
        break;
      case 'topStrip':
        _mapperOutput = {
          x: b.x + b.width * 0.1,
          y: b.y + b.height * 0.05,
          width:  b.width * 0.8,
          height: b.height * 0.15
        };
        break;
      case 'center':
        _mapperOutput = {
          x: b.x + b.width  / 2 - 400,
          y: b.y + b.height / 2 - 100,
          width:  800,
          height: 200
        };
        break;
    }
    applyOutputToMapperRect();
    applyOutputToElectron();
  });
});

/* ── Numeric input sync ─────────────────────────── */
let _numInputDebounce = null;
function _syncNumericInputs(live) {
  _mapperOutput.x      = parseFloat(winXEl.value)      || 0;
  _mapperOutput.y      = parseFloat(winYEl.value)      || 0;
  _mapperOutput.width  = parseFloat(winWidthEl.value)  || 800;
  _mapperOutput.height = parseFloat(winHeightEl.value) || 200;
  applyOutputToMapperRect();
  if (!live) applyOutputToElectron();
}
[winXEl, winYEl, winWidthEl, winHeightEl].forEach(el => {
  if (!el) return;
  el.addEventListener('input', () => {
    clearTimeout(_numInputDebounce);
    _numInputDebounce = setTimeout(() => _syncNumericInputs(false), 400);
    _syncNumericInputs(true); // update mapper instantly, defer Electron call
  });
  el.addEventListener('change', () => {
    clearTimeout(_numInputDebounce);
    _syncNumericInputs(false);
  });
  el.addEventListener('keydown', e => {
    if (e.key === 'Enter') { clearTimeout(_numInputDebounce); _syncNumericInputs(false); el.blur(); }
  });
});

/* ═══════════════════════════════════════════════════════
   MAPPING PRESETS
═══════════════════════════════════════════════════════ */

function loadMappingPresets() {
  try { return JSON.parse(localStorage.getItem('livetext_mapping_presets') || '[]'); }
  catch (_) { return []; }
}

function saveMappingPresets(list) {
  try { localStorage.setItem('livetext_mapping_presets', JSON.stringify(list)); }
  catch (_) {}
}

function displaysFingerprint(displays) {
  return displays.map(d => `${d.id}:${d.bounds.width}x${d.bounds.height}`).sort().join('|');
}

function renderMapperPresets() {
  if (!mapperPresetsStrip) return;
  const presets = loadMappingPresets();
  mapperPresetsStrip.innerHTML = '';

  if (presets.length === 0) {
    const empty = document.createElement('div');
    empty.style.cssText = 'font-size:11px; color:var(--text-muted); text-align:center; padding:10px; grid-column:1/-1;';
    empty.innerHTML = `<span class="lang-he">אין קבועות שמורות</span><span class="lang-en">${t('No saved presets')}</span>`;
    mapperPresetsStrip.appendChild(empty);
    return;
  }

  presets.forEach((p, idx) => {
    const card = document.createElement('div');
    card.className = 'mapper-preset-card';
    card.innerHTML = `
      <div class="mapper-preset-thumb"></div>
      <div class="mapper-preset-name">${escapeHtml(p.name)}</div>
      <div class="mapper-preset-info">${Math.round(p.output.width)}×${Math.round(p.output.height)}</div>
      <button class="mapper-preset-delete" title="Delete">✕</button>
    `;
    const thumb = card.querySelector('.mapper-preset-thumb');
    drawPresetThumbnail(thumb, p);

    card.addEventListener('click', (e) => {
      if (e.target.classList.contains('mapper-preset-delete')) return;
      applyMappingPreset(p);
    });
    card.querySelector('.mapper-preset-delete').addEventListener('click', (e) => {
      e.stopPropagation();
      const list = loadMappingPresets();
      list.splice(idx, 1);
      saveMappingPresets(list);
      renderMapperPresets();
    });

    mapperPresetsStrip.appendChild(card);
  });
}

function drawPresetThumbnail(container, preset) {
  // SVG thumbnail of the display arrangement + output rectangle
  const displays = preset.displays || [];
  if (displays.length === 0) return;

  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  displays.forEach(d => {
    minX = Math.min(minX, d.bounds.x);
    minY = Math.min(minY, d.bounds.y);
    maxX = Math.max(maxX, d.bounds.x + d.bounds.width);
    maxY = Math.max(maxY, d.bounds.y + d.bounds.height);
  });

  const svgW = container.clientWidth  || 100;
  const svgH = container.clientHeight || 52;
  const scale = Math.min(svgW / (maxX - minX), svgH / (maxY - minY));

  const svg = `<svg viewBox="0 0 ${svgW} ${svgH}" style="width:100%;height:100%">
    ${displays.map(d => `<rect
      x="${(d.bounds.x - minX) * scale}"
      y="${(d.bounds.y - minY) * scale}"
      width="${d.bounds.width  * scale}"
      height="${d.bounds.height * scale}"
      fill="#1a1d24" stroke="#3a4050" stroke-width="0.5"/>`).join('')}
    <rect
      x="${(preset.output.x - minX) * scale}"
      y="${(preset.output.y - minY) * scale}"
      width="${preset.output.width  * scale}"
      height="${preset.output.height * scale}"
      fill="rgba(0, 229, 160, 0.35)" stroke="#00e5a0" stroke-width="0.8"/>
  </svg>`;
  container.innerHTML = svg;
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, c =>
    ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
}

function applyMappingPreset(preset) {
  _mapperOutput = { ...preset.output };
  applyOutputToMapperRect();
  applyOutputToElectron();
}

const _btnSaveMapping = document.getElementById('btn-save-mapping');
if (_btnSaveMapping) _btnSaveMapping.addEventListener('click', () => {
  const nameEl = document.getElementById('mapper-preset-name');
  if (!nameEl) return;
  const name = (nameEl.value || '').trim();
  if (!name) { nameEl.focus(); return; }
  const list = loadMappingPresets();
  list.push({
    name,
    createdAt: Date.now(),
    output:    { ..._mapperOutput },
    displays:  _mapperDisplays.map(d => ({ id: d.id, bounds: d.bounds })),
    fingerprint: displaysFingerprint(_mapperDisplays)
  });
  saveMappingPresets(list);
  nameEl.value = '';
  renderMapperPresets();
});

function maybeAutoRestorePreset() {
  const fp = displaysFingerprint(_mapperDisplays);
  const list = loadMappingPresets();
  const match = list.find(p => p.fingerprint === fp);
  if (match) {
    const sessionKey = 'livetext_mapping_session_' + fp;
    const alreadyPrompted = sessionStorage.getItem(sessionKey);
    if (!alreadyPrompted) {
      sessionStorage.setItem(sessionKey, '1');
      const use = confirm(`זוהה מיפוי שמור: "${match.name}" — להפעיל?\nRecognized saved mapping: "${match.name}" — apply it?`);
      if (use) applyMappingPreset(match);
    }
  }
}

/* ═══════════════════════════════════════════════════════
   EXPORT
═══════════════════════════════════════════════════════ */

document.querySelectorAll('.fmt-select-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    exportFormat = btn.dataset.fmt;
    document.querySelectorAll('.fmt-select-btn').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
  });
});

btnExport.addEventListener('click', async () => {
  if (sessionLog.length === 0) {
    showExportStatus('אין רשומות / No entries to export', 'error');
    return;
  }
  const filename = (exportFilenameEl.value.trim() || 'livetext-session');
  const content  = sessionLog.join('\n');

  try {
    const result = await window.electronAPI.exportSession({ content, format: exportFormat, filename });
    if (result && result.success) {
      showExportStatus('נשמר בהצלחה / Saved', 'success');
    } else {
      showExportStatus('שגיאה / Error', 'error');
    }
  } catch (_) {
    showExportStatus('שגיאה / Error', 'error');
  }
});

// "Export Word" on the Session Log: the whole journal as a Word file, at any time.
btnLogExport.addEventListener('click', async () => {
  if (sessionLog.length === 0) {
    flashLogExport('אין רשומות / No entries');
    return;
  }
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  const filename = `livetext-${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}-${p(d.getHours())}-${p(d.getMinutes())}`;
  btnLogExport.disabled = true;
  try {
    const res = await window.electronAPI.exportSession({ content: sessionLog.join('\n'), format: 'docx', filename });
    if (res && res.success) flashLogExport('✓ נשמר / Saved');
    else if (res && res.error) flashLogExport('שגיאה / Error');
  } catch (_) {
    flashLogExport('שגיאה / Error');
  } finally {
    btnLogExport.disabled = false;
  }
});

function flashLogExport(msg) {
  if (!btnLogExport._label) btnLogExport._label = btnLogExport.innerHTML;
  btnLogExport.textContent = msg;
  clearTimeout(btnLogExport._timer);
  btnLogExport._timer = setTimeout(() => {
    btnLogExport.innerHTML = btnLogExport._label;
  }, 2500);
}

function showExportStatus(msg, type) {
  exportStatusEl.textContent = msg;
  exportStatusEl.className   = type;
  clearTimeout(exportStatusEl._timer);
  exportStatusEl._timer = setTimeout(() => {
    exportStatusEl.textContent = '';
    exportStatusEl.className   = '';
  }, 3500);
}

/* ═══════════════════════════════════════════════════════
   PRESETS
═══════════════════════════════════════════════════════ */

function getSettingsSnapshot() {
  return {
    ...settings,
    winX:      parseInt(winXEl     && winXEl.value,      10) || 0,
    winY:      parseInt(winYEl     && winYEl.value,      10) || 0,
    winWidth:  parseInt(winWidthEl && winWidthEl.value,  10) || 800,
    winHeight: parseInt(winHeightEl&& winHeightEl.value, 10) || 200
  };
}

function applySettingsSnapshot(snap) {
  if (!snap) return;
  const mode = settings.outputMode;
  Object.assign(settings, snap);
  if (aiRunning()) settings.outputMode = mode; // an AI run (captions or voice follow) keeps its mode

  // Sync all UI controls to the loaded values
  fontFamilyEl.value          = settings.fontFamily;
  fontSizeNum.value           = settings.fontSize;
  fontSizeSlider.value        = settings.fontSize;
  fontSizeVal.textContent     = settings.fontSize;
  textColorEl.value           = settings.textColor;
  strokeColorEl.value         = settings.strokeColor;
  strokeWidthEl.value         = settings.strokeWidth;
  strokeWidthVal.textContent  = settings.strokeWidth;
  bgColorEl.value             = settings.bgColor;
  bgOpacityEl.value           = settings.bgOpacity;
  bgOpacityVal.textContent    = settings.bgOpacity;
  paddingEl.value             = settings.padding;
  paddingVal.textContent      = settings.padding;
  if (paddingHEl)  paddingHEl.value         = settings.paddingH != null ? settings.paddingH : settings.padding;
  if (paddingHVal) paddingHVal.textContent  = settings.paddingH != null ? settings.paddingH : settings.padding;
  maxLinesEl.value            = settings.maxLines;

  // Direction
  if (settings.direction === 'rtl') {
    btnRtl.classList.add('active');
    btnLtr.classList.remove('active');
    editor.dir = 'rtl';
  } else {
    btnLtr.classList.add('active');
    btnRtl.classList.remove('active');
    editor.dir = 'ltr';
  }

  // Alignment
  document.querySelectorAll('.align-btn').forEach(b =>
    b.classList.toggle('active', b.dataset.align === settings.textAlign));

  // Format toggles
  [btnBold, settingsBold].forEach(b => b.classList.toggle('active', settings.bold));
  [btnItalic, settingsItalic].forEach(b => b.classList.toggle('active', settings.italic));
  [btnUnderline, settingsUnderline].forEach(b => b.classList.toggle('active', settings.underline));

  editor.style.fontFamily = `'${settings.fontFamily}', serif`;

  // Restore box position / size if present in the snapshot
  if (winWidthEl  && snap.winWidth  != null) winWidthEl.value  = snap.winWidth;
  if (winHeightEl && snap.winHeight != null) winHeightEl.value = snap.winHeight;
  if (winXEl      && snap.winX      != null) winXEl.value      = snap.winX;
  if (winYEl      && snap.winY      != null) winYEl.value      = snap.winY;
  if (winXEl && winYEl && winWidthEl && winHeightEl &&
      (snap.winWidth != null || snap.winHeight != null || snap.winX != null || snap.winY != null)) {
    window.electronAPI.repositionOutput({
      x:      parseInt(winXEl.value, 10)      || 0,
      y:      parseInt(winYEl.value, 10)      || 0,
      width:  parseInt(winWidthEl.value, 10)  || 800,
      height: parseInt(winHeightEl.value, 10) || 200
    });
  }

  sendOverlay();
}

btnSavePreset.addEventListener('click', () => {
  const name = presetNameEl.value.trim();
  if (!name) return;
  const presets = getUserPresets();
  presets[name] = getSettingsSnapshot();
  try { localStorage.setItem('livetext_presets', JSON.stringify(presets)); } catch (_) {}
  rebuildUserPresetOptions();
  presetNameEl.value = '';
});

btnLoadPreset.addEventListener('click', () => {
  const val = presetLoadEl.value;
  if (!val) return;
  const snap = BUILTIN_PRESETS[val] || getUserPresets()[val];
  if (snap) applySettingsSnapshot(snap);
});

function getUserPresets() {
  try { return JSON.parse(localStorage.getItem('livetext_presets') || '{}'); }
  catch (_) { return {}; }
}

function rebuildUserPresetOptions() {
  // Remove existing user-saved options (not the built-in ones)
  Array.from(presetLoadEl.options).forEach(opt => {
    if (opt.value && !opt.value.startsWith('__')) opt.remove();
  });
  const presets = getUserPresets();
  Object.keys(presets).forEach(name => {
    const opt = document.createElement('option');
    opt.value = name;
    opt.textContent = name;
    presetLoadEl.appendChild(opt);
  });
}

/* ═══════════════════════════════════════════════════════
   SETTINGS TABS
═══════════════════════════════════════════════════════ */

document.querySelectorAll('.tab-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
    document.querySelectorAll('.tab-content').forEach(p => p.classList.remove('active'));
    btn.classList.add('active');
    const panel = document.querySelector(`.tab-content[data-tab="${btn.dataset.tab}"]`);
    if (panel) panel.classList.add('active');
  });
});

/* ═══════════════════════════════════════════════════════
   MARKERS
═══════════════════════════════════════════════════════ */

let markerCounter = 0;

function insertMarker() {
  if (refusedDuringCaptions()) return; // the AI captions editor is read-only and on air
  const labelInputEl = document.getElementById('marker-label-input');
  const customLabel  = labelInputEl ? labelInputEl.value.trim() : '';
  markerCounter++;
  const id    = markerCounter;
  const label = customLabel || String(id);

  const span = document.createElement('span');
  span.className           = 'livetext-marker';
  span.contentEditable     = 'false';
  span.dataset.markerId    = String(id);
  span.dataset.markerLabel = label;
  span.textContent         = `⚑${label}`;

  if (settings.outputMode === 'prompter') {
    // In prompter mode the real content lives in virtualDoc, not in #editor.
    // Insert at the current caret in prompterInlineEditor if possible,
    // otherwise append at the end of virtualDoc.
    const inlineSel = window.getSelection();
    let inserted = false;
    if (inlineSel && inlineSel.rangeCount > 0 &&
        prompterInlineEditor && prompterInlineEditor.contains(inlineSel.getRangeAt(0).commonAncestorContainer)) {
      const r = inlineSel.getRangeAt(0).cloneRange();
      r.collapse(true);
      r.insertNode(span);
      const nr = document.createRange();
      nr.setStartAfter(span); nr.collapse(true);
      inlineSel.removeAllRanges(); inlineSel.addRange(nr);
      // Sync the inline editor back to virtualDoc
      if (prompterInlineEditor) {
        _virtualContent = prompterInlineEditor.innerHTML;
        virtualDoc.innerHTML = _virtualContent;
      }
      inserted = true;
    }
    if (!inserted) {
      virtualDoc.appendChild(span);
      _virtualContent = virtualDoc.innerHTML;
    }
    if (labelInputEl) labelInputEl.value = '';
    renderEditorPreview();
    renderMarkerList();
    if (liveMode) sendOverlay();
    return;
  }

  // Livetext mode — insert at the current caret in #editor,
  // falling back to end-of-content if the selection is missing or outside.
  editor.focus();
  const sel = window.getSelection();
  let range;
  if (sel && sel.rangeCount > 0 &&
      editor.contains(sel.getRangeAt(0).commonAncestorContainer)) {
    range = sel.getRangeAt(0).cloneRange();
    range.collapse(true);
  } else {
    // No valid caret inside editor — place marker at the end
    range = document.createRange();
    range.selectNodeContents(editor);
    range.collapse(false);
  }

  range.insertNode(span);

  // Move cursor to just after the marker
  const newRange = document.createRange();
  newRange.setStartAfter(span);
  newRange.collapse(true);
  if (sel) { sel.removeAllRanges(); sel.addRange(newRange); }

  if (labelInputEl) labelInputEl.value = '';

  renderMarkerList();
  if (liveMode) sendOverlay();
}

function renderMarkerList() {
  const listEl     = document.getElementById('markers-list');
  const countEl    = document.getElementById('markers-count');
  if (!listEl) return;

  const source  = settings.outputMode === 'prompter' ? virtualDoc : editor;
  const markers = Array.from(source.querySelectorAll('.livetext-marker'));

  if (countEl) countEl.textContent = markers.length > 0 ? `(${markers.length})` : '';

  if (markers.length === 0) {
    listEl.innerHTML = `<div class="markers-empty"><span class="lang-he">אין סמנים עדיין</span><span class="lang-en">${t('No markers yet')}</span></div>`;
    return;
  }

  listEl.innerHTML = '';
  markers.forEach(span => {
    const id    = span.dataset.markerId;
    const label = span.dataset.markerLabel || id;

    // Derive a short context snippet around the marker
    let context = '';
    const parent = span.parentNode;
    if (parent) {
      const clone = parent.cloneNode(true);
      clone.querySelectorAll('.livetext-marker').forEach(m => {
        if (m.dataset.markerId === id) m.replaceWith('↓');
        else m.remove();
      });
      context = (clone.textContent || '').trim().slice(0, 40);
    }

    const item = document.createElement('div');
    item.className = 'marker-item';
    item.innerHTML =
      `<span class="marker-item-badge">⚑${label}</span>` +
      `<span class="marker-item-label" title="${context}">${context || '…'}</span>` +
      `<button class="marker-item-jump-edit" data-id="${id}" title="Jump to this marker in the editor"><span class="lang-he">עריכה</span><span class="lang-en">${t('Edit')}</span></button>` +
      `<button class="marker-item-jump-out"  data-id="${id}" title="Scroll output to this marker"><span class="lang-he">פלט</span><span class="lang-en">${t('Out')}</span></button>` +
      `<button class="marker-item-del"       data-id="${id}">✕</button>`;
    listEl.appendChild(item);
  });

  listEl.querySelectorAll('.marker-item-jump-edit').forEach(btn => {
    btn.addEventListener('click', () => jumpToMarker(btn.dataset.id));
  });
  listEl.querySelectorAll('.marker-item-jump-out').forEach(btn => {
    btn.addEventListener('click', () => jumpOutputToMarker(btn.dataset.id));
  });
  listEl.querySelectorAll('.marker-item-del').forEach(btn => {
    btn.addEventListener('click', () => deleteMarker(btn.dataset.id));
  });
}

function jumpToMarker(id) {
  const span = editor.querySelector(`.livetext-marker[data-marker-id="${id}"]`);
  if (!span) return;
  span.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  const sel   = window.getSelection();
  const range = document.createRange();
  range.setStartAfter(span);
  range.collapse(true);
  sel.removeAllRanges();
  sel.addRange(range);
  editor.focus();
}

function jumpOutputToMarker(id) {
  if (settings.outputMode === 'prompter') {
    // Push the latest content (so the marker anchor exists in the output DOM)
    // then ask the output to scroll. The output broadcasts its new offset
    // back to control via broadcastScrollOffset, which updates _prompterOffset
    // and re-renders the preview — keeping editor + output in sync.
    if (window.electronAPI && window.electronAPI.sendPrompterSync) {
      try { window.electronAPI.sendPrompterSync(buildPrompterPayload()); } catch (_) {}
    }
    if (window.electronAPI && window.electronAPI.scrollOutputToMarker) {
      setTimeout(() => window.electronAPI.scrollOutputToMarker(id), 80);
    }
    return;
  }

  // LiveText mode: jump page navigation to the marker's line.
  // buildLiveLines() walks the editor DOM and produces an authoritative
  // map markerId → lineIndex that cannot drift from livePages.
  buildLiveLines();
  let targetLine = _liveMarkerLines[String(id)];
  if (targetLine == null) targetLine = 0;
  // Do NOT clamp to (livePages.length - maxLines): the user expects the
  // marker line to land at the TOP of the output box. If the marker is
  // near the end of the text, the box may show fewer than maxLines lines
  // — that's the desired behaviour.
  targetLine = Math.max(0, Math.min(targetLine, livePages.length - 1));
  showLivePage(targetLine);
}

function deleteMarker(id) {
  const source = settings.outputMode === 'prompter' ? virtualDoc : editor;
  const span = source.querySelector(`.livetext-marker[data-marker-id="${id}"]`);
  if (!span) return;
  span.parentNode.removeChild(span);
  if (settings.outputMode === 'prompter') {
    _virtualContent = virtualDoc.innerHTML;
    renderEditorPreview();
  }
  renderMarkerList();
  if (liveMode) sendOverlay();
}

function clearAllMarkers() {
  const source = settings.outputMode === 'prompter' ? virtualDoc : editor;
  source.querySelectorAll('.livetext-marker').forEach(m => m.parentNode.removeChild(m));
  if (settings.outputMode === 'prompter') {
    _virtualContent = virtualDoc.innerHTML;
    renderEditorPreview();
  }
  renderMarkerList();
  if (liveMode) sendOverlay();
}

document.getElementById('btn-add-marker').addEventListener('click', insertMarker);
document.getElementById('btn-insert-marker').addEventListener('click', insertMarker);
document.getElementById('btn-clear-markers').addEventListener('click', clearAllMarkers);

// "Go Live" — return from marker-jump browsing to live-follow mode
document.getElementById('btn-go-live').addEventListener('click', () => {
  livePageIndex = -1;
  sendOverlay();
  updateNavUI();
});

/* ═══════════════════════════════════════════════════════
   TEXT COLOUR & HIGHLIGHT PALETTE
═══════════════════════════════════════════════════════ */

// Save selection before palette opens (clicking palette buttons loses focus)
let _savedRange = null;

function saveSel() {
  const sel = window.getSelection();
  _savedRange = (sel && sel.rangeCount > 0) ? sel.getRangeAt(0).cloneRange() : null;
}

function restoreSel() {
  if (!_savedRange) return;
  const sel = window.getSelection();
  sel.removeAllRanges();
  sel.addRange(_savedRange);
}

function applyFgColor(color) {
  restoreSel();
  editor.focus();
  document.execCommand('styleWithCSS', false, true);
  document.execCommand('foreColor', false, color);
  document.getElementById('palette-fg-preview').style.color = color;
  closePalettes();
  if (liveMode) sendOverlay();
}

function applyHighlight(color) {
  restoreSel();
  editor.focus();
  document.execCommand('styleWithCSS', false, true);
  if (color === 'transparent') {
    document.execCommand('hiliteColor', false, 'transparent');
  } else {
    document.execCommand('hiliteColor', false, color);
  }
  const prev = document.getElementById('palette-hl-preview');
  prev.style.color = (color === 'transparent') ? 'var(--text-muted)' : color;
  closePalettes();
  if (liveMode) sendOverlay();
}

function closePalettes() {
  document.querySelectorAll('.color-palette').forEach(p => p.classList.remove('open'));
}

// Toggle open/close for each palette, save selection before opening
document.getElementById('btn-palette-fg').addEventListener('mousedown', (e) => {
  e.preventDefault(); // don't steal focus from editor
  saveSel();
  const pal = document.getElementById('palette-fg');
  const wasOpen = pal.classList.contains('open');
  closePalettes();
  if (!wasOpen) pal.classList.add('open');
});

document.getElementById('btn-palette-hl').addEventListener('mousedown', (e) => {
  e.preventDefault();
  saveSel();
  const pal = document.getElementById('palette-hl');
  const wasOpen = pal.classList.contains('open');
  closePalettes();
  if (!wasOpen) pal.classList.add('open');
});

// Swatch clicks — use mousedown so selection stays intact
document.querySelectorAll('#palette-fg .swatch').forEach(btn => {
  btn.addEventListener('mousedown', (e) => { e.preventDefault(); applyFgColor(btn.dataset.color); });
});
document.querySelectorAll('#palette-hl .swatch').forEach(btn => {
  btn.addEventListener('mousedown', (e) => { e.preventDefault(); applyHighlight(btn.dataset.color); });
});

// Custom colour apply
document.getElementById('btn-fg-custom').addEventListener('mousedown', (e) => {
  e.preventDefault();
  applyFgColor(document.getElementById('fg-custom-color').value);
});
document.getElementById('btn-hl-custom').addEventListener('mousedown', (e) => {
  e.preventDefault();
  applyHighlight(document.getElementById('hl-custom-color').value);
});

// Clear buttons
document.getElementById('btn-fg-clear').addEventListener('mousedown', (e) => {
  e.preventDefault();
  restoreSel(); editor.focus();
  document.execCommand('styleWithCSS', false, true);
  document.execCommand('removeFormat', false, null);
  closePalettes();
  if (liveMode) sendOverlay();
});
document.getElementById('btn-hl-clear').addEventListener('mousedown', (e) => {
  e.preventDefault();
  applyHighlight('transparent');
});

// Close palettes when clicking anywhere outside
document.addEventListener('mousedown', (e) => {
  if (!e.target.closest('.color-palette-wrap')) closePalettes();
});

// Keyboard shortcuts
editor.addEventListener('keydown', (e) => {
  if (['ArrowUp','ArrowDown','ArrowLeft','ArrowRight','Home','End','PageUp','PageDown'].includes(e.key)) return;
  if (LtMacKeys.modKey(e) && e.shiftKey && (e.key === 'C' || e.key === 'c')) { e.preventDefault(); saveSel(); document.getElementById('palette-fg').classList.toggle('open'); }
  if (LtMacKeys.modKey(e) && e.shiftKey && (e.key === 'H' || e.key === 'h')) { e.preventDefault(); saveSel(); document.getElementById('palette-hl').classList.toggle('open'); }
}, true);

/* ═══════════════════════════════════════════════════════
   SCROLL SPEED
═══════════════════════════════════════════════════════ */

const pitchEl    = document.getElementById('scroll-pitch');
const speedValEl = document.getElementById('scroll-speed-val');
const pitchBar   = document.getElementById('pitch-bar');

function updateScrollFromPitch(raw) {
  const val = parseFloat(raw);
  settings.scrollSpeed = Math.abs(val);
  settings.scrollDir   = val >= 0 ? 'up' : 'down';
  if (val === 0) {
    speedValEl.textContent = '■ Stop';
  } else if (val > 0) {
    speedValEl.textContent = '↑ ' + Math.abs(val).toFixed(1);
  } else {
    speedValEl.textContent = '↓ ' + Math.abs(val).toFixed(1);
  }
  // Store scroll speed — output window uses this to scroll
  _prompterScrollSpeed = val;
  if (typeof LtVoiceFollow !== 'undefined') LtVoiceFollow.setSpeed(val); // manual speed pauses voice follow
  // Send updated payload immediately so output + preview pick up new speed
  if (settings.outputMode === 'prompter') {
    if (!_prompterIntervalId) startPrompterLoop();
    else window.electronAPI.sendPrompterSync(buildPrompterPayload());
  }
  sendOverlay();
}

pitchEl.addEventListener('input', () => updateScrollFromPitch(pitchEl.value));

// Spring-back to centre on release (pointer, mouse, touch)
function releasePitch() {
  pitchEl.value = 0;
  updateScrollFromPitch(0);
}
pitchEl.addEventListener('pointerup',  releasePitch);
pitchEl.addEventListener('touchend',   releasePitch);
pitchEl.addEventListener('mouseleave', (e) => { if (e.buttons > 0) releasePitch(); });

document.getElementById('btn-scroll-stop').addEventListener('click', () => {
  pitchEl.value = 0;
  updateScrollFromPitch(0);
});

/* ── Pitch bar collapse toggle ───────────────────────── */
const pitchBarEl     = document.getElementById('pitch-bar');
const pitchBarHeader = document.getElementById('pitch-bar-header');
if (pitchBarHeader && pitchBarEl) {
  pitchBarHeader.addEventListener('click', () => {
    const collapsed = pitchBarEl.classList.toggle('collapsed');
    pitchBarHeader.classList.toggle('open', !collapsed);
  });
}

/* ── Prompter zoom ───────────────────────────────────── */
const prompterZoomEl    = document.getElementById('prompter-zoom');
const prompterZoomValEl = document.getElementById('prompter-zoom-val');

if (prompterZoomEl) {
  prompterZoomEl.addEventListener('input', () => {
    const v = parseFloat(prompterZoomEl.value);
    settings.prompterZoom = v;
    if (prompterZoomValEl) prompterZoomValEl.textContent = `${v.toFixed(1)}×`;
    updateViewportIndicator();
    if (settings.outputMode === 'prompter') {
      window.electronAPI.sendPrompterSync(buildPrompterPayload());
    }
  });
}

/* ═══════════════════════════════════════════════════════
   VIRTUAL DOCUMENT
   In prompter mode, the editor becomes a read-only preview.
   The real content lives in #virtual-doc.
═══════════════════════════════════════════════════════ */

let _virtualContent = '';     // authoritative HTML content
let _prompterOffset = 0;      // latest offset broadcast from output
let _lastPreviewContent = ''; // tracks what HTML is currently in the preview wrap
let _prompterSyncEditorEnabled = false; // whether the inline editor tracks the output scroll

// Preview-only view transform (control window only — does NOT affect output)
let _previewViewZoom = 1;
let _previewPanX = 0;
let _previewPanY = 0;

function syncVirtualFromEditor() {
  _virtualContent = editor.innerHTML;
  virtualDoc.innerHTML = _virtualContent;
}

function syncEditorFromVirtual() {
  editor.innerHTML = _virtualContent;
}

function renderEditorPreview() {
  if (settings.outputMode !== 'prompter') return;

  editor.scrollTop = 0;
  editor.style.padding = '0';
  editor.style.background = '#000000';

  // Size the preview box to match output aspect ratio, scaled to fit the panel
  const editorWrap = document.getElementById('editor-wrap');
  if (editorWrap && _mapperOutput.width > 0 && _mapperOutput.height > 0) {
    const outputAR = _mapperOutput.width / _mapperOutput.height;
    const panel    = editorWrap.parentElement;
    const panelW   = (panel ? panel.clientWidth  : 0) || 500;
    const panelH   = (panel ? panel.clientHeight : 0) || 400;
    const toolbar  = document.getElementById('toolbar');
    const usedH    = toolbar ? toolbar.clientHeight : 44;
    const availH   = panelH - usedH;
    const maxH     = availH * 0.45;  // preview uses at most 45% of available height
    const minH     = Math.max(60, availH * 0.15); // always at least 15%

    let previewW = panelW;
    let previewH = previewW / outputAR;
    if (previewH > maxH) { previewH = maxH; previewW = previewH * outputAR; }
    if (previewH < minH) { previewH = minH; previewW = previewH * outputAR; }
    if (previewW > panelW) { previewW = panelW; previewH = previewW / outputAR; }

    editorWrap.style.width      = `${Math.round(previewW)}px`;
    editorWrap.style.height     = `${Math.round(previewH)}px`;
    editorWrap.style.aspectRatio = 'unset';
    editorWrap.style.maxHeight  = 'none';
    editorWrap.style.flex       = '0 0 auto';
    editorWrap.style.alignSelf  = 'center';
  }

  // Find or create the preview wrapper — only rebuild DOM when content changes
  let wrap = editor.querySelector(':scope > .preview-wrap');
  if (!wrap) {
    wrap = document.createElement('div');
    wrap.className = 'preview-wrap';
    wrap.innerHTML = _virtualContent;
    editor.innerHTML = '';
    editor.appendChild(wrap);
    _lastPreviewContent = _virtualContent;
  } else if (_virtualContent !== _lastPreviewContent) {
    wrap.innerHTML = _virtualContent;
    _lastPreviewContent = _virtualContent;
  }

  /* ── Match the output layout exactly ─────────────────
     The output renders at:
       width  = outputWindowWidth
       font   = fontSize × scale   where scale = (outputWidth / 800) × zoom
     Line-wrapping is equivalent to 800px @ fontSize×zoom because
       characters/line ∝ width / font = 800 / (fontSize × zoom)
     in both the output and the 800px preview.

     Vertical positions in the 800px/fontSize×zoom layout are
     zoom× the base-800px positions. The broadcast offset is in
     base-800px space (output applies offset × scale) so the
     preview must translate by offset × zoom.

     Finally we CSS-scale(editorWidth / 800) to fit the editor. */

  const zoom          = settings.prompterZoom || 2.0;
  const effectiveFont = settings.fontSize * zoom;
  const dir           = settings.direction === 'ltr' ? 'left' : 'right';
  const editorW       = editor.clientWidth || editor.offsetWidth || 400;
  const displayScale  = editorW / 800;

  wrap.style.cssText =
    `position:relative; will-change:transform;` +
    `width:800px;` +
    `font-family:'${settings.fontFamily}', serif;` +
    `font-size:${effectiveFont}px;` +
    `line-height:1.6;` +
    `color:${settings.textColor};` +
    `direction:${settings.direction};` +
    `text-align:${settings.textAlign};` +
    `font-weight:${settings.bold ? 'bold' : 'normal'};` +
    `font-style:${settings.italic ? 'italic' : 'normal'};` +
    `text-decoration:${settings.underline ? 'underline' : 'none'};` +
    `padding:0;` +
    `transform-origin:top ${dir};` +
    `transform:translate(${_previewPanX}px, ${_previewPanY}px) scale(${displayScale * _previewViewZoom}) translateY(${-_prompterOffset * zoom}px);`;

  updatePreviewZoomReadout();
}

function updatePreviewZoomReadout() {
  const r = document.getElementById('preview-zoom-readout');
  if (r) r.textContent = `${Math.round(_previewViewZoom * 100)}%`;
}

function setPreviewViewZoom(newZoom, anchorX, anchorY) {
  const z = Math.max(0.25, Math.min(8, newZoom));
  if (z === _previewViewZoom) return;
  // Keep the point under (anchorX, anchorY) (relative to #editor) stationary.
  if (typeof anchorX === 'number' && typeof anchorY === 'number') {
    const k = z / _previewViewZoom;
    _previewPanX = anchorX - k * (anchorX - _previewPanX);
    _previewPanY = anchorY - k * (anchorY - _previewPanY);
  }
  _previewViewZoom = z;
  renderEditorPreview();
}

function resetPreviewView() {
  _previewViewZoom = 1;
  _previewPanX = 0;
  _previewPanY = 0;
  renderEditorPreview();
}

/* ─── Output mode toggle ───────────────────────────── */

function syncEditorToPrompterStyle() {
  // Make the editor visually match the prompter output (WYSIWYG)
  editor.style.fontFamily = `'${settings.fontFamily}', serif`;
  editor.style.fontSize   = `${settings.fontSize}px`;
  editor.style.color      = settings.textColor;
  editor.style.textAlign  = settings.textAlign;
  editor.style.direction  = settings.direction;
  const { r, g, b } = hexToRgb(settings.bgColor);
  editor.style.background = `rgb(${r},${g},${b})`;
}

function resetEditorStyle() {
  editor.style.fontSize   = '';
  editor.style.color      = '';
  editor.style.textAlign  = '';
  editor.style.background = '';
  editor.style.padding    = '';
  editor.style.direction  = settings.direction;
  // Reset editor-wrap aspect-ratio override
  const editorWrap = document.getElementById('editor-wrap');
  if (editorWrap) {
    editorWrap.style.aspectRatio = '';
    editorWrap.style.flex        = '';
    editorWrap.style.alignSelf   = '';
    editorWrap.style.maxHeight   = '';
    editorWrap.style.width       = '';
  }
}

function hexToRgb(hex) {
  const clean = (hex || '#000000').replace('#', '').padEnd(6, '0');
  return {
    r: parseInt(clean.slice(0, 2), 16) || 0,
    g: parseInt(clean.slice(2, 4), 16) || 0,
    b: parseInt(clean.slice(4, 6), 16) || 0
  };
}

/* ═══════════════════════════════════════════════════════
   PROMPTER CONTENT BROADCAST — sends text + styles at
   10 Hz via IPC. Scroll offset is owned by the output.
═══════════════════════════════════════════════════════ */

let _prompterIntervalId  = null;
let _prompterScrollSpeed = 0;
let _lastSentHash        = '';

function buildPrompterPayload() {
  // In prompter mode, source content comes from virtual doc (not editor)
  const source = settings.outputMode === 'prompter' ? virtualDoc : editor;
  const clone  = source.cloneNode(true);

  clone.querySelectorAll('.livetext-marker').forEach(m => {
    const anchor = document.createElement('span');
    anchor.id    = `lt-anchor-${m.dataset.markerId}`;
    // Invisible anchor on output — keeps id for jumpToMarker but renders nothing.
    anchor.style.cssText = 'display:inline;font-size:0;line-height:0;width:0;height:0;overflow:hidden;visibility:hidden;';
    m.replaceWith(anchor);
  });

  const vW = parseFloat(virtualDoc.style.width) || 800;

  return {
    html:             clone.innerHTML,
    direction:        virtualDoc.dir || 'rtl',
    textAlign:        settings.textAlign,
    fontFamily:       settings.fontFamily,
    fontSize:         settings.fontSize,
    textColor:        settings.textColor,
    bold:             settings.bold,
    italic:           settings.italic,
    underline:        settings.underline,
    bgColor:          '#000000',
    scrollSpeed:      _prompterScrollSpeed,
    editorWidth:      vW,
    editorHeight:     0,
    editorPadding:    0,
    editorPaddingH:   (settings.paddingH != null ? settings.paddingH : settings.padding),
    editorLineHeight: 1.6,
    prompterZoom:     settings.prompterZoom
  };
}

let _localPrompterOffset = 0; // local estimated offset when no output window is open
let _localPrompterRafId  = null;

function startPrompterLoop() {
  if (_prompterIntervalId) return;

  // Broadcast content + speed at 10 Hz
  _prompterIntervalId = setInterval(() => {
    const payload = buildPrompterPayload();
    window.electronAPI.sendPrompterSync(payload);
  }, 100);
  // Send first frame immediately
  window.electronAPI.sendPrompterSync(buildPrompterPayload());

  // Local RAF: advances _prompterOffset for sync when no output window is broadcasting
  if (!_localPrompterRafId) {
    let _lastTs = null;
    function localTick(ts) {
      if (_lastTs !== null) {
        const dt = ts - _lastTs;
        if (_prompterScrollSpeed !== 0) {
          _localPrompterOffset += _prompterScrollSpeed * 0.4 * (dt / 16.67);
          if (_localPrompterOffset < 0) _localPrompterOffset = 0;
          // Only drive from local offset when the real output isn't broadcasting
          // (i.e. _prompterOffset hasn't changed recently — we check if they're equal)
          if (_prompterSyncEditorEnabled) {
            syncInlineEditorToOffset(_localPrompterOffset);
          }
        }
      }
      _lastTs = ts;
      _localPrompterRafId = requestAnimationFrame(localTick);
    }
    _localPrompterRafId = requestAnimationFrame(localTick);
  }
}

function stopPrompterLoop() {
  if (_prompterIntervalId) { clearInterval(_prompterIntervalId); _prompterIntervalId = null; }
  if (_localPrompterRafId) { cancelAnimationFrame(_localPrompterRafId); _localPrompterRafId = null; }
  _localPrompterOffset = 0;
  _prompterScrollSpeed = 0;
  _lastSentHash = '';
}

function setOutputMode(mode) {
  // No switch between captions and prompter while AI listens, in either direction (voice follow
  // runs in prompter mode).
  if ((mode === 'prompter' || settings.outputMode === 'prompter') && refusedDuringAi()) return;
  const prevMode = settings.outputMode;
  settings.outputMode = mode;

  document.querySelectorAll('.output-mode-btn').forEach(b => {
    b.classList.toggle('active', b.dataset.mode === mode);
  });

  const appEl = document.getElementById('app');
  const editorWrap = document.getElementById('editor-wrap');
  if (mode === 'prompter') {
    appEl.classList.add('mode-prompter');
    editor.classList.add('editor-prompter-mode');
    editorWrap.classList.add('editor-wrap-prompter');
    syncEditorToPrompterStyle();
    // Copy editor content into virtual doc and switch to preview rendering
    if (prevMode !== 'prompter') {
      syncVirtualFromEditor();
      _prompterOffset = 0;
    }
    if (editorPreviewBadge) {
      editorPreviewBadge.style.display = 'block';
      editorPreviewBadge.textContent   = '● LIVE';
      editorPreviewBadge.classList.remove('paused');
    }
    // Hide the in-panel preview — the popup preview window replaces it
    const editorWrapEl = document.getElementById('editor-wrap');
    if (editorWrapEl) editorWrapEl.style.display = 'none';
    const previewViewCtrl = document.getElementById('preview-view-controls');
    if (previewViewCtrl) previewViewCtrl.style.display = 'none';
    // Start the sync loop immediately so pitch slider and preview window work
    // without needing to click "Open" first
    startPrompterLoop();
    // Populate the inline editor with current virtual content
    if (prompterInlineEditor) {
      prompterInlineEditor.innerHTML = _virtualContent;
      prompterInlineEditor.dir = virtualDoc.dir || 'rtl';
    }
    // First-time hint: suggest opening edit window
    if (prevMode !== 'prompter') {
      const hintShown = (() => { try { return localStorage.getItem('livetext_edit_hint'); } catch(_) { return 'yes'; } })();
      if (hintShown !== 'yes') {
        setTimeout(() => {
          const useEdit = confirm('פרומפטר: העורך הופך לתצוגה בלבד. האם לפתוח חלון עריכה?\nPrompter: editor becomes read-only. Open edit window?');
          if (useEdit && window.electronAPI && window.electronAPI.openEditWindow) {
            window.electronAPI.openEditWindow();
          }
          try { localStorage.setItem('livetext_edit_hint', 'yes'); } catch(_) {}
        }, 300);
      }
    }
  } else {
    appEl.classList.remove('mode-prompter');
    editor.classList.remove('editor-prompter-mode');
    editorWrap.classList.remove('editor-wrap-prompter');
    editorWrap.style.display = '';
    const _previewViewCtrl = document.getElementById('preview-view-controls');
    if (_previewViewCtrl) _previewViewCtrl.style.display = '';
    if (prevMode === 'prompter') {
      // Leaving prompter: copy virtual content back so editor is editable again
      _lastPreviewContent = '';
      syncEditorFromVirtual();
      const wrap = editor.querySelector(':scope > .preview-wrap');
      if (wrap) {
        while (wrap.firstChild) editor.insertBefore(wrap.firstChild, wrap);
        wrap.remove();
      }
    }
    resetEditorStyle();
    if (editorPreviewBadge) editorPreviewBadge.style.display = 'none';
  }

  // Prompter screen section only visible in Prompter mode
  const prompterScreenSection = document.getElementById('prompter-screen-section');
  if (prompterScreenSection) prompterScreenSection.style.display = mode === 'prompter' ? '' : 'none';

  // Prompter zoom section only visible in Prompter mode
  const prompterZoomSection = document.getElementById('prompter-zoom-section');
  if (prompterZoomSection) prompterZoomSection.style.display = mode === 'prompter' ? '' : 'none';

  // Pitch bar only functional in prompter mode
  if (pitchBar) pitchBar.classList.toggle('pitch-disabled', mode !== 'prompter');
  if (mode !== 'prompter') {
    pitchEl.value = 0;
    updateScrollFromPitch(0);
    stopPrompterLoop();
    setPrompterSyncEditor(false);
    // Switching away from prompter: restore overlay window
    if (window.electronAPI && window.electronAPI.switchOutputMode) {
      window.electronAPI.switchOutputMode('overlay', null);
    }
  }

  if (mode !== 'prompter') {
    sendOverlay();
  }
  // For prompter mode: wait for user to click "Open Prompter"
  updateViewportIndicator();
}

document.querySelectorAll('.output-mode-btn').forEach(btn => {
  btn.addEventListener('click', () => setOutputMode(btn.dataset.mode));
});

/* ── Prompter inline editor: sync typing to virtual doc ── */
if (prompterInlineEditor) {
  prompterInlineEditor.addEventListener('input', () => {
    if (settings.outputMode !== 'prompter') return;
    _virtualContent = prompterInlineEditor.innerHTML;
    virtualDoc.innerHTML = _virtualContent;
    renderEditorPreview();
  });
  // Mirror direction changes
  prompterInlineEditor.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      // Allow default contenteditable behaviour
    }
  });
}

/* ── Prompter sync-to-output: scroll the inline editor with the output ── */

/**
 * Scroll the inline editor so the currently-playing line is visible.
 * `offset` is the prompter's scroll offset in virtual (800px) space.
 * The inline editor renders full text at its own font size, so we
 * convert the offset to a fraction of the total content and apply it
 * as scrollTop.
 */
function syncInlineEditorToOffset(offset) {
  if (!prompterInlineEditor) return;
  // The output's prompterScrollOffset is in pre-scale/pre-zoom units.
  // Zoom and baseScale are applied only in the CSS transform, not in the offset value.
  // So the correct mapping is purely by font-size ratio:
  //   editorScrollTop = offset * (editorFontSize / settings.fontSize)
  // Equivalently: fraction = offset / (scrollHeight * fontSize / editorFontSize)
  const editorFont   = 22; // #prompter-inline-editor font-size from CSS
  const outputFont   = settings.fontSize || 56; // base font size (pre-zoom, pre-scale)
  const totalVirtualH = prompterInlineEditor.scrollHeight * outputFont / editorFont;
  const fraction      = totalVirtualH > 0 ? offset / totalVirtualH : 0;
  const newScrollTop  = fraction * prompterInlineEditor.scrollHeight;

  prompterInlineEditor.scrollTop = newScrollTop;

  // Update the position highlight bar
  updateSyncHighlight(newScrollTop);
}

function updateSyncHighlight(scrollTop) {
  let hl = document.getElementById('prompter-sync-highlight');
  if (!_prompterSyncEditorEnabled) { if (hl) hl.remove(); return; }
  if (!prompterInlineEditor) return;
  if (!hl) {
    hl = document.createElement('div');
    hl.id = 'prompter-sync-highlight';
    prompterInlineEditor.parentElement.style.position = 'relative';
    prompterInlineEditor.parentElement.appendChild(hl);
  }
  // Height = one "screen" worth of content at current ratio (no zoom — offset is pre-zoom)
  const editorFont  = 22;
  const outputFont  = settings.fontSize || 56;
  const ratio       = editorFont / outputFont;
  const editorRect  = prompterInlineEditor.getBoundingClientRect();
  const parentRect  = prompterInlineEditor.parentElement.getBoundingClientRect();
  const visibleH    = prompterInlineEditor.clientHeight;
  const hlH         = Math.max(20, visibleH * ratio);
  const topInEditor = scrollTop - prompterInlineEditor.scrollTop;
  const topInParent = (editorRect.top - parentRect.top) + topInEditor;
  hl.style.top    = `${Math.round(topInParent)}px`;
  hl.style.height = `${Math.round(hlH)}px`;
}

function setPrompterSyncEditor(enabled) {
  _prompterSyncEditorEnabled = enabled;
  const btn = document.getElementById('btn-prompter-sync-editor');
  if (btn) btn.classList.toggle('active', enabled);
  if (!prompterInlineEditor) return;
  if (enabled) {
    prompterInlineEditor.contentEditable = 'false';
    prompterInlineEditor.classList.add('synced-to-output');
    // Immediately jump to current offset
    syncInlineEditorToOffset(_prompterOffset);
  } else {
    prompterInlineEditor.contentEditable = 'true';
    prompterInlineEditor.classList.remove('synced-to-output');
    const hl = document.getElementById('prompter-sync-highlight');
    if (hl) hl.remove();
  }
}

/* ═══════════════════════════════════════════════════════
   PAGE NAVIGATION (livetext mode)
   PageDown/PageUp through pre-written editor text.
   Pages are chunks of `maxLines` lines each.
═══════════════════════════════════════════════════════ */

let _liveMarkerLines = {}; // { [markerId]: lineIndexInLivePages }

/**
 * Builds livePages (the array of "logical lines" that LiveText paginates over)
 * AND an authoritative map from markerId → lineIndex.
 *
 * A logical line is a run of inline content terminated by either a `<br>` or
 * a block-level boundary (`<div>` / `<p>`). This walks the editor DOM directly
 * — no string parsing — so the marker→line mapping cannot drift from the
 * actual line splits.
 */
function buildLiveLines() {
  // Heal any previously-corrupted state where a single marker was DOM-split
  // into two spans with duplicate data-marker-id (an old bug — autoWrap used
  // to split inside marker text). Keep the FIRST occurrence; strip the class
  // and id from subsequent ones so they don't disturb the line mapping.
  const seenMarkerIds = new Set();
  editor.querySelectorAll('.livetext-marker').forEach(m => {
    const id = m.dataset.markerId;
    if (!id) return;
    if (seenMarkerIds.has(id)) {
      m.classList.remove('livetext-marker');
      delete m.dataset.markerId;
    } else {
      seenMarkerIds.add(id);
    }
  });

  livePages       = [];
  _liveMarkerLines = {};
  let current     = '';      // HTML buffer for the line being built
  let currentHasContent = false;

  function flushLine() {
    if (currentHasContent) {
      livePages.push(current);
    }
    current = '';
    currentHasContent = false;
  }

  // Returns true if the node represents an empty <br> in a contenteditable
  // div (e.g. `<div><br></div>` placeholder). We still treat it as a line
  // break, but the surrounding empty line is dropped by flushLine().
  function isBR(node) {
    return node.nodeType === Node.ELEMENT_NODE && node.tagName === 'BR';
  }

  // Recursive walk over inline content. Block-level elements (DIV, P) get
  // their own line treatment in walkBlock().
  function walkInline(node) {
    if (node.nodeType === Node.TEXT_NODE) {
      const t = node.textContent;
      if (t) {
        current += escapeForBuffer(t);
        if (t.trim() !== '') currentHasContent = true;
      }
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;

    if (isBR(node)) {
      flushLine();
      return;
    }

    if (node.classList && node.classList.contains('livetext-marker')) {
      const id = node.dataset.markerId;
      // Record this marker on the CURRENT (in-progress) line. The line index
      // it ends up at is livePages.length AFTER the eventual flush — which
      // equals the current value of livePages.length, because non-empty
      // lines append at that index.
      // First-occurrence wins: don't overwrite if marker already mapped.
      if (id != null && _liveMarkerLines[String(id)] == null) {
        _liveMarkerLines[String(id)] = livePages.length;
      }
      // Embed an anchor span so the output overlay can find the marker too.
      current += `<span id="lt-anchor-${id}" data-marker-id="${id}" `
              +  `style="display:inline;font-size:0;line-height:0;width:0;height:0;overflow:hidden;"></span>`;
      currentHasContent = true;
      return;
    }

    // Block elements nested inside an inline run: treat as block boundary.
    const tag = node.tagName;
    if (tag === 'DIV' || tag === 'P') {
      flushLine();
      walkBlock(node);
      return;
    }

    // Generic inline element: serialize wrapper and recurse over children
    const opening = openingTag(node);
    const closing = `</${tag.toLowerCase()}>`;
    current += opening;
    for (const child of node.childNodes) walkInline(child);
    current += closing;
  }

  function walkBlock(node) {
    // A DIV or P starts a new line; its children go into the current buffer.
    if (node.nodeType === Node.ELEMENT_NODE &&
        (node.tagName === 'DIV' || node.tagName === 'P')) {
      for (const child of node.childNodes) walkInline(child);
      flushLine();
      return;
    }
    walkInline(node);
  }

  function openingTag(el) {
    let s = `<${el.tagName.toLowerCase()}`;
    for (const a of el.attributes) {
      s += ` ${a.name}="${String(a.value).replace(/"/g, '&quot;')}"`;
    }
    return s + '>';
  }

  // Editor children are a mix of top-level blocks (DIV/P), text nodes,
  // BRs and inline elements. Walk them in order.
  for (const child of editor.childNodes) {
    if (child.nodeType === Node.ELEMENT_NODE &&
        (child.tagName === 'DIV' || child.tagName === 'P')) {
      walkBlock(child);
    } else {
      walkInline(child);
    }
  }
  flushLine();

  if (livePages.length === 0) livePages = [''];
}

// Minimal HTML-escape for text node contents going into the buffer
function escapeForBuffer(t) {
  return t.replace(/&/g, '&amp;')
          .replace(/</g, '&lt;')
          .replace(/>/g, '&gt;');
}

function updateNavUI() {
  if (!btnNavLive) return;
  const isBrowsing = livePageIndex >= 0;
  if (isBrowsing) {
    btnNavLive.classList.add('browsing');
    const maxIdx = Math.max(0, livePages.length - 1);
    btnNavPrev.disabled = livePageIndex <= 0;
    btnNavNext.disabled = livePageIndex >= maxIdx;
  } else {
    btnNavLive.classList.remove('browsing');
    btnNavPrev.disabled = false;
    btnNavNext.disabled = false;
  }
}

function showLivePage(n) {
  if (captionsRunning()) return; // page browsing would freeze AI captions on air
  buildLiveLines();
  livePageIndex = Math.max(0, Math.min(n, livePages.length - 1));
  // Show a window of maxLines lines starting from livePageIndex
  const maxL = settings.maxLines || 3;
  const slice = livePages.slice(livePageIndex, livePageIndex + maxL);
  const payload = buildPayload();
  payload.text = slice.join('<br>');
  // We are sending a pre-sliced page — stop the output from re-clipping
  // around the editor's caret position.
  payload.cursorLineIndex = -1;
  window.electronAPI.sendOverlay(payload);
  updateViewportIndicator();
  updateNavUI();
}

function advanceLivePage() {
  if (settings.outputMode !== 'livetext') return;
  buildLiveLines();
  // Allow paging all the way to the very last line. The output now top-anchors
  // and tolerates a short slice (showing fewer than maxLines lines near EOF),
  // so we don't stop early at livePages.length - maxLines anymore.
  const maxIdx = Math.max(0, livePages.length - 1);
  if (livePageIndex < 0) {
    // From live mode: jump to the first page
    showLivePage(0);
  } else if (livePageIndex < maxIdx) {
    showLivePage(livePageIndex + 1);
  }
}

function retreatLivePage() {
  if (settings.outputMode !== 'livetext') return;
  buildLiveLines();
  if (livePageIndex < 0) {
    // From live mode: jump to the last line
    const maxIdx = Math.max(0, livePages.length - 1);
    showLivePage(maxIdx);
  } else if (livePageIndex > 0) {
    showLivePage(livePageIndex - 1);
  } else {
    // Was at page 0 — return to live mode
    livePageIndex = -1;
    sendOverlay();
    updateNavUI();
  }
}

/* ═══════════════════════════════════════════════════════
   LANGUAGE SWITCH
═══════════════════════════════════════════════════════ */

/**
 * Scans labels, section titles, and action buttons for bilingual text
 * formatted as "עברית / English" and wraps each part in .lang-he / .lang-en spans.
 * This lets CSS show only the active language without touching every element.
 */
function initBilingualLabels() {
  const textEls = [
    ...document.querySelectorAll('.ctrl-row > label'),
    ...document.querySelectorAll('.section-title'),
    document.querySelector('.toggle-wrap > span'),
    document.querySelector('#session-log-header span:first-child')
  ].filter(Boolean);

  textEls.forEach(el => {
    const t = el.textContent;
    const idx = t.indexOf(' / ');
    if (idx === -1) return;
    const he = t.slice(0, idx).trim();
    const en = t.slice(idx + 3).trim();
    el.innerHTML = `<span class="lang-he">${he}</span><span class="lang-en">${en}</span>`;
  });

  // Action buttons with bilingual labels
  const bilingualBtns = [
    btnClear, btnPush, btnApplyPos, btnExport,
    document.getElementById('btn-load-preset'),
    document.getElementById('btn-save-preset')
  ].filter(Boolean);

  bilingualBtns.forEach(btn => {
    const t = btn.textContent || btn.innerText;
    const idx = t.indexOf(' / ');
    if (idx === -1) return;
    const he = t.slice(0, idx).trim();
    const en = t.slice(idx + 3).trim();
    btn.innerHTML = `<span class="lang-he">${he}</span><span class="lang-en">${en}</span>`;
  });

  // Seed the log count with bilingual spans
  logCountEl.innerHTML = `<span class="lang-he">0 רשומות</span><span class="lang-en">0 ${t('entries')}</span>`;
}

function setLang(lang) {
  const supported = ['he','en','de','es','fr','it','nl','pt'];
  if (!supported.includes(lang)) lang = 'he';
  _activeLang = lang;
  document.body.classList.remove('lang-he', 'lang-en');
  if (lang === 'he') {
    document.body.classList.add('lang-he');
    restoreEnglish();
  } else {
    document.body.classList.add('lang-en');
    restoreEnglish();
    if (lang !== 'en') applyLangOverride(lang);
  }
  if (langSelectEl) langSelectEl.value = lang;
  // Refresh dynamic count strings with current language
  if (logCountEl) {
    const count = sessionLog.length;
    logCountEl.innerHTML = `<span class="lang-he">${count} רשומות</span><span class="lang-en">${count} ${t('entries')}</span>`;
  }
  try { localStorage.setItem('livetext_lang', lang); } catch (_) {}
  renderMarkerList();
  window.dispatchEvent(new CustomEvent('livetext:ui-lang', { detail: lang }));
}

if (langSelectEl) {
  langSelectEl.addEventListener('change', () => setLang(langSelectEl.value));
}

/* ═══════════════════════════════════════════════════════
   NIKUD INSERT
   Inserts a nikud diacritic character at the cursor position
   in the main editor.
═══════════════════════════════════════════════════════ */

function insertNikud(char) {
  if (refusedDuringCaptions()) return; // the AI captions editor is read-only and on air
  editor.focus();
  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0) return;
  const range = sel.getRangeAt(0);
  range.deleteContents();
  const textNode = document.createTextNode(char);
  range.insertNode(textNode);
  // Move cursor after inserted character
  range.setStartAfter(textNode);
  range.collapse(true);
  sel.removeAllRanges();
  sel.addRange(range);
  // In prompter mode the caret is in the inline editor: run its usual sync so the script (and the
  // output) get the mark now rather than at the next keystroke.
  if (settings.outputMode === 'prompter' && prompterInlineEditor && prompterInlineEditor.contains(textNode)) {
    prompterInlineEditor.dispatchEvent(new Event('input'));
  }
  if (liveMode) sendOverlay();
}

// Wire nikud buttons in the Nikud tab
document.querySelectorAll('.nikud-btn').forEach(btn => {
  btn.addEventListener('mousedown', (e) => {
    e.preventDefault(); // prevent losing editor focus
    insertNikud(btn.dataset.nikud);
  });
});

/* ═══════════════════════════════════════════════════════
   KEY BINDINGS
   Rebindable keyboard shortcuts.
═══════════════════════════════════════════════════════ */

const DEFAULT_BINDINGS = {
  switchLiveText:  'F1',
  switchPrompter:  'F3',
  push:            'Ctrl+Enter',
  clearDisplay:    'Escape',
  livePageNext:    'Ctrl+ArrowDown',
  livePagePrev:    'Ctrl+ArrowUp',
  goLive:          'Home',
  insertMarker:    'Ctrl+M',
  openHelp:        'Ctrl+F1',
  toggleAi:        '',
  toggleFollow:    ''
};

const ACTION_LABELS = {
  switchLiveText:  { he: 'מצב טקסט חי',        en: 'Live Text mode'  },
  switchPrompter:  { he: 'מצב טלפרומפטר',       en: 'Prompter mode'   },
  push:            { he: 'שלח לפלט',            en: 'Push to output'  },
  clearDisplay:    { he: 'הסתר תצוגה',          en: 'Hide output'     },
  livePageNext:    { he: 'עמוד הבא',            en: 'Next page'       },
  livePagePrev:    { he: 'עמוד קודם',           en: 'Previous page'   },
  goLive:          { he: 'חזור לשידור חי',       en: 'Go Live'         },
  insertMarker:    { he: 'הוסף סמן',            en: 'Insert marker'   },
  openHelp:        { he: 'פתח עזרה',            en: 'Open help'       },
  toggleAi:        { he: 'הפעל/עצור תמלול AI',  en: 'Start/stop AI captions' },
  toggleFollow:    { he: 'הפעלה/השהיה של מעקב קולי', en: 'Voice follow on/off' }
};

let keyBindings    = {};
let _capturingAction = null;

function loadBindings() {
  try {
    const saved = JSON.parse(localStorage.getItem('livetext_keybindings') || 'null');
    keyBindings = saved || { ...DEFAULT_BINDINGS };
  } catch (_) {
    keyBindings = { ...DEFAULT_BINDINGS };
  }
}

function saveBindings() {
  try { localStorage.setItem('livetext_keybindings', JSON.stringify(keyBindings)); } catch (_) {}
}

function normaliseKey(e) {
  const parts = [];
  if (LtMacKeys.modKey(e)) parts.push('Ctrl');
  if (e.altKey)   parts.push('Alt');
  if (e.shiftKey) parts.push('Shift');
  let key = LtMacKeys.shortcutKey(e);
  if (key === ' ')      key = 'Space';
  if (key.length === 1) key = key.toUpperCase();
  if (!['Control', 'Alt', 'Shift', 'Meta'].includes(key)) parts.push(key);
  return parts.join('+');
}

function renderBindingsList() {
  const listEl = document.getElementById('bindings-list');
  if (!listEl) return;
  listEl.innerHTML = '';
  for (const [action, labels] of Object.entries(ACTION_LABELS)) {
    const row = document.createElement('div');
    row.className = 'binding-row';
    row.dataset.action = action;

    const nameEl = document.createElement('span');
    nameEl.className = 'binding-name';
    nameEl.innerHTML = `<span class="lang-he">${labels.he}</span><span class="lang-en">${labels.en}</span>`;

    const keyEl = document.createElement('kbd');
    keyEl.className = 'binding-key';
    keyEl.textContent = LtMacKeys.label(keyBindings[action] || '—');

    const resetBtn = document.createElement('button');
    resetBtn.className = 'action-btn binding-reset';
    resetBtn.textContent = '↺';
    resetBtn.title = 'Reset to default';
    resetBtn.addEventListener('click', (ev) => {
      ev.stopPropagation();
      keyBindings[action] = DEFAULT_BINDINGS[action];
      saveBindings();
      renderBindingsList();
    });

    row.appendChild(nameEl);
    row.appendChild(keyEl);
    row.appendChild(resetBtn);
    row.addEventListener('click', () => {
      if (_capturingAction === action) { _capturingAction = null; renderBindingsList(); return; }
      _capturingAction = action;
      renderBindingsList();
      const activeRow = listEl.querySelector(`.binding-row[data-action="${action}"]`);
      if (activeRow) activeRow.classList.add('binding-capturing');
      const kbd = activeRow?.querySelector('.binding-key');
      if (kbd) kbd.textContent = '… press key …';
    });

    listEl.appendChild(row);
  }
}

function dispatchAction(actionId) {
  switch (actionId) {
    case 'switchLiveText':  setOutputMode('livetext'); break;
    case 'switchPrompter':  setOutputMode('prompter'); break;
    case 'push':            pushToOutput();            break;
    case 'clearDisplay':
      if (settings.outputMode === 'prompter') setOutputMode('livetext');
      else clearDisplay();
      break;
    case 'livePageNext':    advanceLivePage();         break;
    case 'livePagePrev':    retreatLivePage();         break;
    case 'goLive':          livePageIndex = -1; sendOverlay(); updateNavUI(); break;
    case 'insertMarker':    insertMarker();            break;
    case 'openHelp':        window.electronAPI.openHelp(); break;
    case 'openEditWindow':  window.electronAPI.openEditWindow(); break;
    case 'toggleAi':        if (aiLoaded()) LtAi.toggle(); break;
    case 'toggleFollow':    if (typeof LtVoiceFollow !== 'undefined') LtVoiceFollow.toggle(); break;
  }
}

// An Escape that closes the quit dialog, the context menu or the find bar belongs to them and
// must not also run a binding: Hide would blank the output, or toggle the sticky AI hide.
// (Key capture in the Keys tab already takes Escape before any binding is looked up.)
function escapeClosesUi(e) {
  if (e.key !== 'Escape') return false;
  const shown = (id) => { const el = document.getElementById(id); return !!el && el.style.display !== 'none'; };
  return shown('quit-modal') || shown('models-modal') || shown('lt-context-menu')
    || !!(e.target && e.target.closest && e.target.closest('#find-bar'));
}

/* ═══════════════════════════════════════════════════════
   MIDI CONTROL
   Web MIDI API integration with Learn-mode binding.
═══════════════════════════════════════════════════════ */

let midiAccess       = null;
let midiBindings     = {};
let _midiLearnAction = null;

const MIDI_EXTRA_ACTIONS = {
  pitchControl: { he: 'שליטת Pitch (CC)',  en: 'Pitch control (CC)' }
};

function loadMidiBindings() {
  try {
    const saved = JSON.parse(localStorage.getItem('livetext_midibindings') || 'null');
    midiBindings = saved || {};
  } catch (_) {
    midiBindings = {};
  }
}

function saveMidiBindings() {
  try { localStorage.setItem('livetext_midibindings', JSON.stringify(midiBindings)); } catch (_) {}
}

async function initMidi() {
  const statusEl = document.getElementById('midi-status');
  if (!navigator.requestMIDIAccess) {
    if (statusEl) statusEl.textContent = 'Web MIDI not supported';
    return;
  }
  try {
    midiAccess = await navigator.requestMIDIAccess({ sysex: false });
    midiAccess.inputs.forEach(input => { input.onmidimessage = onMidiMessage; });
    midiAccess.onstatechange = () => {
      midiAccess.inputs.forEach(input => { input.onmidimessage = onMidiMessage; });
      updateMidiStatus();
    };
    updateMidiStatus();
  } catch (err) {
    if (statusEl) statusEl.textContent = 'MIDI access denied';
  }
}

function updateMidiStatus() {
  const statusEl = document.getElementById('midi-status');
  if (!statusEl || !midiAccess) return;
  const names = [];
  midiAccess.inputs.forEach(i => { if (i.state === 'connected') names.push(i.name); });
  statusEl.textContent = names.length > 0
    ? `Connected: ${names.join(', ')}`
    : 'No MIDI devices';
}

function onMidiMessage(msg) {
  const [status, data1, data2] = msg.data;
  const cmd = status & 0xF0;
  const ch  = status & 0x0F;

  if (cmd === 0x90 && data2 > 0) {
    // Note On
    const key = `${ch}:note:${data1}`;
    if (_midiLearnAction) {
      midiBindings[key] = _midiLearnAction;
      _midiLearnAction = null;
      saveMidiBindings();
      renderMidiList();
      return;
    }
    const action = midiBindings[key];
    if (action) dispatchAction(action);
  } else if (cmd === 0xB0) {
    // Control Change
    const key = `${ch}:cc:${data1}`;
    if (_midiLearnAction) {
      midiBindings[key] = _midiLearnAction;
      _midiLearnAction = null;
      saveMidiBindings();
      renderMidiList();
      return;
    }
    const action = midiBindings[key];
    if (action === 'pitchControl') {
      // Map CC value (0-127) to pitch range (-10 to +10); a centred fader gives exactly 0
      const pitch = LtMidiPitch.ccToPitch(data2);
      pitchEl.value = pitch;
      updateScrollFromPitch(pitch);
    } else if (action) {
      if (data2 > 63) dispatchAction(action);
    }
  }
}

function renderMidiList() {
  const listEl = document.getElementById('midi-list');
  if (!listEl) return;
  listEl.innerHTML = '';

  const allActions = { ...ACTION_LABELS, ...MIDI_EXTRA_ACTIONS };
  for (const [action, labels] of Object.entries(allActions)) {
    const row = document.createElement('div');
    row.className = 'binding-row midi-row';
    row.dataset.action = action;

    const nameEl = document.createElement('span');
    nameEl.className = 'binding-name';
    nameEl.innerHTML = `<span class="lang-he">${labels.he}</span><span class="lang-en">${labels.en}</span>`;

    const boundEntry = Object.entries(midiBindings).find(([, v]) => v === action);
    const keyEl = document.createElement('kbd');
    keyEl.className = 'binding-key';
    keyEl.textContent = boundEntry ? boundEntry[0] : '—';

    const learnBtn = document.createElement('button');
    learnBtn.className = 'action-btn midi-learn-btn';
    learnBtn.innerHTML = '<span class="lang-he">למד</span><span class="lang-en">Learn</span>';
    learnBtn.addEventListener('click', (ev) => {
      ev.stopPropagation();
      if (_midiLearnAction === action) { _midiLearnAction = null; renderMidiList(); return; }
      _midiLearnAction = action;
      renderMidiList();
      const activeRow = listEl.querySelector(`.midi-row[data-action="${action}"]`);
      if (activeRow) activeRow.classList.add('binding-capturing');
      const kbd = activeRow?.querySelector('.binding-key');
      if (kbd) kbd.textContent = '… send MIDI …';
    });

    const clearBtn = document.createElement('button');
    clearBtn.className = 'action-btn binding-reset';
    clearBtn.textContent = '✕';
    clearBtn.title = 'Clear';
    clearBtn.addEventListener('click', (ev) => {
      ev.stopPropagation();
      for (const [k, v] of Object.entries(midiBindings)) {
        if (v === action) delete midiBindings[k];
      }
      saveMidiBindings();
      renderMidiList();
    });

    row.appendChild(nameEl);
    row.appendChild(keyEl);
    row.appendChild(learnBtn);
    row.appendChild(clearBtn);
    listEl.appendChild(row);
  }
}

/* ═══════════════════════════════════════════════════════
   INITIALISE
═══════════════════════════════════════════════════════ */

function init() {
  editor.style.fontFamily = `'${settings.fontFamily}', serif`;
  initBilingualLabels();
  stampEnglishOrigins();
  const savedLang = (() => { try { const s = localStorage.getItem('livetext_lang'); return ['he','en','de','es','fr','it','nl','pt'].includes(s) ? s : 'he'; } catch(_) { return 'he'; } })();
  setLang(savedLang);
  loadDisplays();
  initMapper();
  // Set initial mapper output to match Electron's current output window bounds
  _mapperOutput = { x: 100, y: 800, width: 800, height: 200 };
  applyOutputToMapperRect();
  rebuildUserPresetOptions();

  // Key bindings
  loadBindings();
  renderBindingsList();
  const btnResetBindings = document.getElementById('btn-reset-bindings');
  if (btnResetBindings) btnResetBindings.addEventListener('click', () => {
    keyBindings = { ...DEFAULT_BINDINGS };
    saveBindings();
    renderBindingsList();
  });

  // MIDI
  loadMidiBindings();
  renderMidiList();
  initMidi();
  const btnClearMidi = document.getElementById('btn-clear-midi');
  if (btnClearMidi) btnClearMidi.addEventListener('click', () => {
    midiBindings = {};
    saveMidiBindings();
    renderMidiList();
  });

  // Update viewport indicator when the editor scrolls or window resizes
  editor.addEventListener('scroll', () => updateViewportIndicator());
  window.addEventListener('resize', () => updateViewportIndicator());

  // Re-send overlay when caret moves via keyboard/mouse
  editor.addEventListener('keyup', (e) => {
    if (['ArrowUp','ArrowDown','ArrowLeft','ArrowRight','Home','End','PageUp','PageDown'].includes(e.key)) {
      if (liveMode && settings.outputMode === 'livetext') sendOverlay();
    }
  });
  editor.addEventListener('click', () => {
    if (liveMode && settings.outputMode === 'livetext') sendOverlay();
  });

  sendOverlay();

  // Close-prompter button
  const btnClosePrompter = document.getElementById('btn-close-prompter');
  if (btnClosePrompter) btnClosePrompter.addEventListener('click', () => setOutputMode('livetext'));

  // Open-prompter button: actually launches the output window on the chosen screen
  const btnOpenPrompter = document.getElementById('btn-open-prompter');
  if (btnOpenPrompter) btnOpenPrompter.addEventListener('click', () => {
    if (settings.outputMode !== 'prompter') return;
    const displayId = parseInt(document.getElementById('prompter-display-select')?.value, 10) || null;
    if (window.electronAPI && window.electronAPI.switchOutputMode) {
      window.electronAPI.switchOutputMode('prompter', displayId);
    }
    startPrompterLoop();
  });

  // Preview popup button: opens a movable always-on-top window mirroring the prompter
  const btnOpenPrompterPreview = document.getElementById('btn-open-prompter-preview');
  if (btnOpenPrompterPreview) btnOpenPrompterPreview.addEventListener('click', () => {
    if (!_prompterIntervalId) startPrompterLoop();
    if (window.electronAPI && window.electronAPI.openPrompterPreview) {
      window.electronAPI.openPrompterPreview();
    }
  });

  // Sync-editor-to-output toggle
  const btnSyncEditor = document.getElementById('btn-prompter-sync-editor');
  if (btnSyncEditor) btnSyncEditor.addEventListener('click', () => {
    setPrompterSyncEditor(!_prompterSyncEditorEnabled);
  });

  // Prompter screen section starts hidden
  const pss = document.getElementById('prompter-screen-section');
  if (pss) pss.style.display = 'none';

  // About link
  const aboutLink = document.getElementById('about-link');
  if (aboutLink) {
    aboutLink.addEventListener('click', (e) => {
      e.preventDefault();
      window.electronAPI.openExternal('https://onque.io');
    });
  }

  // Help / About popup buttons
  const btnOpenHelp  = document.getElementById('btn-open-help');
  const btnOpenAbout = document.getElementById('btn-open-about');
  if (btnOpenHelp)  btnOpenHelp.addEventListener('click',  () => window.electronAPI.openHelp());
  if (btnOpenAbout) btnOpenAbout.addEventListener('click', () => window.electronAPI.openAbout());

  // Detached edit window button
  const btnOpenEdit = document.getElementById('btn-open-edit');
  if (btnOpenEdit) btnOpenEdit.addEventListener('click', () => {
    window.electronAPI.openEditWindow();
  });

  // ── File operations triggered from native menu ───────
  async function doImportDocx() {
    if (!window.electronAPI || !window.electronAPI.importDocx) return;
    if (refusedDuringAi()) return;
    try {
      const res = await window.electronAPI.importDocx();
      if (!res || !res.success) {
        if (res && res.error) {
          console.error('[import-docx] error:', res.error);
          alert('Import failed: ' + res.error);
        }
        return;
      }
      if (refusedDuringAi()) return; // AI started while the file dialog was open
      const cleanHtml = sanitizeImportedHTML(res.html || '');
      if (settings.outputMode === 'prompter') {
        _virtualContent = cleanHtml;
        if (virtualDoc)            virtualDoc.innerHTML            = cleanHtml;
        if (prompterInlineEditor)  prompterInlineEditor.innerHTML  = cleanHtml;
        renderEditorPreview();
      } else {
        editor.innerHTML = cleanHtml;
      }
      rewrapAllEditorLines();
      editor.dispatchEvent(new Event('input', { bubbles: true }));
      sendOverlay();
      broadcastToEditWindow();
    } catch (err) {
      console.error('[import-docx] exception:', err);
      alert('Import failed: ' + err.message);
    }
  }

  async function doSaveProject() {
    try {
      const res = await saveProject();
      if (res && res.success) console.log('[project] saved →', res.filePath);
    } catch (err) { alert('Save failed: ' + err.message); }
  }

  async function doOpenProject() {
    if (refusedDuringAi()) return;
    try {
      const res = await window.electronAPI.loadProject();
      if (!res || !res.success) {
        if (res && res.error) alert('Open failed: ' + res.error);
        return;
      }
      applyProject(res.project);
    } catch (err) { alert('Open failed: ' + err.message); }
  }

  if (window.electronAPI.onMenuSaveProject) window.electronAPI.onMenuSaveProject(() => doSaveProject());
  if (window.electronAPI.onMenuOpenProject) window.electronAPI.onMenuOpenProject(() => doOpenProject());
  if (window.electronAPI.onMenuImportDocx)  window.electronAPI.onMenuImportDocx(()  => doImportDocx());

  // Reposition output button — opens standalone position modal
  const btnReposition = document.getElementById('btn-reposition');
  const repositionModal = document.getElementById('reposition-modal');
  const rpClose = document.getElementById('rp-close');
  if (btnReposition && repositionModal) {
    btnReposition.addEventListener('click', () => {
      repositionModal.style.display = 'flex';
      showOutputHighlight();
      _initRepositionModal();
    });
  }
  if (rpClose && repositionModal) {
    rpClose.addEventListener('click', () => {
      repositionModal.style.display = 'none';
      hideOutputHighlight();
    });
    // Close on backdrop click
    repositionModal.addEventListener('click', (e) => {
      if (e.target === repositionModal) {
        repositionModal.style.display = 'none';
        hideOutputHighlight();
      }
    });
  }

  function _initRepositionModal() {
    const rpCanvas = document.getElementById('rp-mapper');
    if (!rpCanvas) return;
    window.electronAPI.getOutputBounds().then(b => {
      if (b && typeof b.x === 'number') {
        _mapperOutput = { x: b.x, y: b.y, width: b.width, height: b.height };
      }
      _doInitRepositionModal(rpCanvas);
    }).catch(() => _doInitRepositionModal(rpCanvas));
  }

  function _doInitRepositionModal(rpCanvas) {
    if (!rpCanvas || _mapperDisplays.length === 0) return;
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    _mapperDisplays.forEach(d => {
      minX = Math.min(minX, d.bounds.x); minY = Math.min(minY, d.bounds.y);
      maxX = Math.max(maxX, d.bounds.x + d.bounds.width); maxY = Math.max(maxY, d.bounds.y + d.bounds.height);
    });
    const virtPadX = Math.round((maxX - minX) * 0.12);
    const virtPadY = Math.round((maxY - minY) * 0.15);
    const virtMinX = minX - virtPadX, virtMinY = minY - virtPadY;
    const virtMaxX = maxX + virtPadX, virtMaxY = maxY + virtPadY;
    const canvasW = rpCanvas.clientWidth || 580;
    const canvasH = rpCanvas.clientHeight || 260;
    const pad = 12;
    const baseScale = Math.min((canvasW - pad*2) / (virtMaxX - virtMinX), (canvasH - pad*2) / (virtMaxY - virtMinY));

    let _rpZoom = 1.0; // zoom multiplier (1 = fit all)
    // pan offset in canvas pixels (panning when zoomed in)
    let _rpPanX = 0, _rpPanY = 0;

    const zoomLabel = document.getElementById('rp-zoom-label');
    function updateZoomLabel() {
      if (zoomLabel) zoomLabel.textContent = `${Math.round(_rpZoom * 100)}%`;
    }

    function getScale() { return baseScale * _rpZoom; }
    function getOffX()  { return pad + (canvasW - pad*2 - (virtMaxX - virtMinX) * getScale()) / 2 + _rpPanX; }
    function getOffY()  { return pad + (canvasH - pad*2 - (virtMaxY - virtMinY) * getScale()) / 2 + _rpPanY; }

    const posX = document.getElementById('rp-pos-x'), posY = document.getElementById('rp-pos-y');
    const posW = document.getElementById('rp-pos-w'), posH = document.getElementById('rp-pos-h');

    let rect = null;

    function renderCanvas() {
      const scale = getScale();
      const offX  = getOffX();
      const offY  = getOffY();
      rpCanvas.innerHTML = '';
      _mapperDisplays.forEach((d, idx) => {
        const el = document.createElement('div');
        el.className = 'mapper-display' + (d.primary ? ' primary' : '');
        el.style.cssText = `left:${offX + (d.bounds.x - virtMinX) * scale}px;top:${offY + (d.bounds.y - virtMinY) * scale}px;width:${d.bounds.width * scale}px;height:${d.bounds.height * scale}px`;
        el.innerHTML = `<div class="mapper-display-label">${idx+1}  ${d.bounds.width}×${d.bounds.height}</div>`;
        rpCanvas.appendChild(el);
      });
      rect = document.createElement('div');
      rect.className = 'mapper-output-rect';
      ['nw','ne','sw','se','n','s','w','e'].forEach(h => {
        const handle = document.createElement('div');
        handle.className = `handle ${h}`; handle.dataset.handle = h;
        rect.appendChild(handle);
      });
      rpCanvas.appendChild(rect);
      syncRect();
      attachDrag();
    }

    function syncRect() {
      if (!rect) return;
      const scale = getScale(), offX = getOffX(), offY = getOffY();
      rect.style.left   = `${offX + (_mapperOutput.x - virtMinX) * scale}px`;
      rect.style.top    = `${offY + (_mapperOutput.y - virtMinY) * scale}px`;
      rect.style.width  = `${_mapperOutput.width * scale}px`;
      rect.style.height = `${_mapperOutput.height * scale}px`;
      if (posX) posX.value = Math.round(_mapperOutput.x);
      if (posY) posY.value = Math.round(_mapperOutput.y);
      if (posW) posW.value = Math.round(_mapperOutput.width);
      if (posH) posH.value = Math.round(_mapperOutput.height);
    }

    function applyPosInputs() {
      const nx = parseFloat(posX?.value); if (!isNaN(nx)) _mapperOutput.x = nx;
      const ny = parseFloat(posY?.value); if (!isNaN(ny)) _mapperOutput.y = ny;
      const nw = parseFloat(posW?.value); if (!isNaN(nw) && nw >= 50) _mapperOutput.width = nw;
      const nh = parseFloat(posH?.value); if (!isNaN(nh) && nh >= 30) _mapperOutput.height = nh;
      syncRect(); applyOutputToElectron(); renderEditorPreview();
    }
    [posX, posY, posW, posH].forEach(inp => {
      if (!inp) return;
      inp.addEventListener('input', applyPosInputs);
      inp.addEventListener('change', applyPosInputs);
      inp.addEventListener('keydown', e => { if (e.key === 'Enter') { applyPosInputs(); inp.blur(); } });
    });

    function attachDrag() {
      if (!rect) return;
      let dragging = null, startMouse = null, startOutput = null;
      let panning = false, panStart = null, panStartPX = null, panStartPY = null;
      rect.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        const handle = e.target.closest('.handle');
        dragging = handle ? handle.dataset.handle : 'move';
        startMouse = { x: e.clientX, y: e.clientY };
        startOutput = { ..._mapperOutput };
        rect.setPointerCapture(e.pointerId);
      });
      rect.addEventListener('pointermove', (e) => {
        if (!dragging) return;
        const scale = getScale();
        const dx = (e.clientX - startMouse.x) / scale;
        const dy = (e.clientY - startMouse.y) / scale;
        if (dragging === 'move') { _mapperOutput.x = startOutput.x + dx; _mapperOutput.y = startOutput.y + dy; }
        else {
          const h = dragging;
          if (h.includes('n')) { _mapperOutput.y = startOutput.y + dy; _mapperOutput.height = startOutput.height - dy; }
          if (h.includes('s')) { _mapperOutput.height = startOutput.height + dy; }
          if (h.includes('w')) { _mapperOutput.x = startOutput.x + dx; _mapperOutput.width = startOutput.width - dx; }
          if (h.includes('e')) { _mapperOutput.width = startOutput.width + dx; }
          if (_mapperOutput.width < 50) _mapperOutput.width = 50;
          if (_mapperOutput.height < 30) _mapperOutput.height = 30;
        }
        syncRect(); applyOutputToElectron(); renderEditorPreview();
      });
      rect.addEventListener('pointerup', () => { dragging = null; });

      // Pan the canvas by middle-mouse or right-click drag on empty area
      rpCanvas.addEventListener('pointerdown', (e) => {
        if (e.target !== rpCanvas) return; // only on empty canvas
        if (e.button !== 0 && e.button !== 1) return;
        e.preventDefault();
        panning = true;
        panStart = { x: e.clientX, y: e.clientY };
        panStartPX = _rpPanX; panStartPY = _rpPanY;
        rpCanvas.setPointerCapture(e.pointerId);
        rpCanvas.style.cursor = 'grabbing';
      });
      rpCanvas.addEventListener('pointermove', (e) => {
        if (!panning) return;
        _rpPanX = panStartPX + (e.clientX - panStart.x);
        _rpPanY = panStartPY + (e.clientY - panStart.y);
        syncRect();
        // reposition display divs without full re-render
        const scale = getScale(), offX = getOffX(), offY = getOffY();
        rpCanvas.querySelectorAll('.mapper-display').forEach((el, idx) => {
          const d = _mapperDisplays[idx];
          if (!d) return;
          el.style.left = `${offX + (d.bounds.x - virtMinX) * scale}px`;
          el.style.top  = `${offY + (d.bounds.y - virtMinY) * scale}px`;
        });
      });
      rpCanvas.addEventListener('pointerup', () => {
        panning = false;
        rpCanvas.style.cursor = 'crosshair';
      });
    }

    // Scroll-wheel zoom (zoom toward cursor position)
    rpCanvas.addEventListener('wheel', (e) => {
      e.preventDefault();
      const factor = e.deltaY < 0 ? 1.15 : 1 / 1.15;
      const newZoom = Math.min(8, Math.max(0.25, _rpZoom * factor));
      // Zoom toward mouse cursor
      const rect2 = rpCanvas.getBoundingClientRect();
      const mx = e.clientX - rect2.left;
      const my = e.clientY - rect2.top;
      const oldScale = getScale();
      const newScale = baseScale * newZoom;
      _rpPanX = mx - (mx - _rpPanX) * (newScale / oldScale);
      _rpPanY = my - (my - _rpPanY) * (newScale / oldScale);
      _rpZoom = newZoom;
      updateZoomLabel();
      renderCanvas();
    }, { passive: false });

    // Zoom buttons
    const btnZoomIn  = document.getElementById('rp-zoom-in');
    const btnZoomOut = document.getElementById('rp-zoom-out');
    const btnZoomFit = document.getElementById('rp-zoom-fit');
    if (btnZoomIn)  btnZoomIn.addEventListener('click',  () => { _rpZoom = Math.min(8, _rpZoom * 1.3); _rpPanX = 0; _rpPanY = 0; updateZoomLabel(); renderCanvas(); });
    if (btnZoomOut) btnZoomOut.addEventListener('click', () => { _rpZoom = Math.max(0.25, _rpZoom / 1.3); _rpPanX = 0; _rpPanY = 0; updateZoomLabel(); renderCanvas(); });
    if (btnZoomFit) btnZoomFit.addEventListener('click', () => { _rpZoom = 1.0; _rpPanX = 0; _rpPanY = 0; updateZoomLabel(); renderCanvas(); });

    updateZoomLabel();
    renderCanvas();

    rpCanvas.parentElement.querySelectorAll('.wizard-quick-btn[data-rq]').forEach(btn => {
      btn.addEventListener('click', () => {
        const primary = _mapperDisplays.find(d => d.primary) || _mapperDisplays[0];
        const b = primary.bounds;
        switch (btn.dataset.rq) {
          case 'fullscreen': _mapperOutput = { x: b.x, y: b.y, width: b.width, height: b.height }; break;
          case 'lowerThird': _mapperOutput = { x: b.x + b.width*0.1, y: b.y + b.height*0.72, width: b.width*0.8, height: b.height*0.2 }; break;
          case 'topStrip':   _mapperOutput = { x: b.x + b.width*0.1, y: b.y + b.height*0.05, width: b.width*0.8, height: b.height*0.15 }; break;
          case 'center':     _mapperOutput = { x: b.x + b.width/2 - 400, y: b.y + b.height/2 - 100, width: 800, height: 200 }; break;
        }
        syncRect(); applyOutputToElectron(); renderEditorPreview();
      });
    });
  }

  // Receive edits from the detached edit window
  if (window.electronAPI && window.electronAPI.onEditIncoming) {
    window.electronAPI.onEditIncoming(({ html, direction }) => {
      if (captionsRunning()) return; // the editor shows AI captions and is read-only
      _suppressEditBroadcast = true;
      if (settings.outputMode === 'prompter') {
        // Update virtual doc — editor will re-render as preview
        _virtualContent = html;
        virtualDoc.innerHTML = html;
        if (direction) {
          virtualDoc.dir = direction;
          settings.direction = direction;
          btnRtl.classList.toggle('active', direction === 'rtl');
          btnLtr.classList.toggle('active', direction === 'ltr');
        }
        renderEditorPreview();
        // Sync to inline editor so it stays consistent with external edit window
        if (prompterInlineEditor) {
          prompterInlineEditor.innerHTML = html;
          if (direction) prompterInlineEditor.dir = direction;
        }
      } else {
        // Overlay / live text: update editor directly as before
        const scrollTop = editor.scrollTop;
        editor.innerHTML = html;
        if (direction) {
          editor.dir = direction;
          btnRtl.classList.toggle('active', direction === 'rtl');
          btnLtr.classList.toggle('active', direction === 'ltr');
          settings.direction = direction;
        }
        editor.scrollTop = scrollTop;
        renderMarkerList();
        if (liveMode && settings.outputMode === 'livetext') sendOverlay();
      }
      _suppressEditBroadcast = false;
    });
  }

  // Respond to edit window requesting initial content
  if (window.electronAPI && window.electronAPI.onEditRequest) {
    window.electronAPI.onEditRequest(() => {
      const source = settings.outputMode === 'prompter' ? virtualDoc : editor;
      if (window.electronAPI && window.electronAPI.broadcastEdit) {
        window.electronAPI.broadcastEdit({
          html:      source.innerHTML,
          direction: source.dir || 'rtl'
        });
      }
    });
  }

  // Listen for scroll offset broadcasts from the output window
  if (window.electronAPI && window.electronAPI.onScrollOffset) {
    window.electronAPI.onScrollOffset((offset) => {
      _prompterOffset = offset;
      _localPrompterOffset = offset; // keep local estimate in sync with real output
      if (settings.outputMode === 'prompter') {
        renderEditorPreview();
        if (editorPreviewBadge) {
          editorPreviewBadge.textContent = '● LIVE';
          editorPreviewBadge.classList.remove('paused');
        }
        if (_prompterSyncEditorEnabled) syncInlineEditorToOffset(offset);
      }
    });
  }

  // ── Global hotkeys (binding-based) ──────────────────
  // Use capture phase so we intercept PageDown/PageUp before the
  // contenteditable editor processes them and jumps multiple lines.
  document.addEventListener('keydown', (e) => {
    // Never intercept arrow keys, home/end, or page-up/down.
    // These must always reach the browser for native caret movement.
    const NAV_KEYS = ['ArrowUp','ArrowDown','ArrowLeft','ArrowRight','Home','End','PageUp','PageDown'];
    if (NAV_KEYS.includes(e.key)) {
      // Ctrl+ArrowUp/Down and PageUp/PageDown can be bound to page navigation
      const isPageNavCandidate =
        (e.key === 'PageUp' || e.key === 'PageDown') ||
        ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && LtMacKeys.modKey(e));
      if (isPageNavCandidate && settings.outputMode === 'livetext') {
        const combo = normaliseKey(e);
        const match = Object.entries(keyBindings).find(([a, k]) => k === combo && (a === 'livePagePrev' || a === 'livePageNext'));
        if (match) {
          e.preventDefault();
          dispatchAction(match[0]);
        }
      }
      return; // let browser handle caret movement
    }

    // If we're capturing a key binding, intercept everything
    if (_capturingAction) {
      // Nav keys cannot be captured as bindings (already returned above)
      e.preventDefault();
      e.stopPropagation();
      const key = normaliseKey(e);
      if (key === 'Escape') { _capturingAction = null; renderBindingsList(); return; }
      keyBindings[_capturingAction] = key;
      _capturingAction = null;
      saveBindings();
      renderBindingsList();
      return;
    }

    const combo = normaliseKey(e);
    // Look up combo in bindings (reverse map: combo → action). An unbound action is '', and
    // so is the combo of a lone Meta key: never match on that.
    const match = Object.entries(keyBindings).find(([, k]) => k && k === combo);
    if (match && !escapeClosesUi(e)) {
      e.preventDefault();
      dispatchAction(match[0]);
      return;
    }

    // Ctrl+Shift+E = open detached edit window (hardcoded)
    if (LtMacKeys.modKey(e) && e.shiftKey && (e.key === 'E' || e.key === 'e')) {
      e.preventDefault();
      window.electronAPI.openEditWindow();
      return;
    }

    // Alt+1‥9 = insert nikud (hardcoded)
    if (e.altKey && !LtMacKeys.modKey(e) && !e.shiftKey) {
      const nikudMap = [
        '\u05B7', '\u05B8', '\u05B6', '\u05B5', '\u05B4',
        '\u05B9', '\u05BB', '\u05BC', '\u05B0'
      ];
      const idx = parseInt(LtMacKeys.shortcutKey(e), 10) - 1;
      if (idx >= 0 && idx < nikudMap.length) {
        e.preventDefault();
        insertNikud(nikudMap[idx]);
      }
    }
  }, true); // capture phase — fires before contenteditable handles PageDown/PageUp
}

init();

/* ═══════════════════════════════════════════════════════
   SETUP WIZARD
═══════════════════════════════════════════════════════ */

const WIZARD_FLAG_KEY = 'livetext_setup_complete';

const wizardOverlay  = document.getElementById('wizard-overlay');
const wizardBody     = document.getElementById('wizard-body');
const wizardProgress = document.getElementById('wizard-progress');
const wizardTitle    = document.getElementById('wizard-title');
const wizardSubtitle = document.getElementById('wizard-subtitle');
const wizardBack     = document.getElementById('wizard-back');
const wizardNext     = document.getElementById('wizard-next');
const wizardSkip     = document.getElementById('wizard-skip');

let wizardState = {
  path:          null,
  step:          0,
  selectedLines: 3,
  selectedColor: 'classic',
  selectedDisplay: null,
  scriptAction:  null
};

function maybeRunWizard() {
  let done = 'no';
  try { done = localStorage.getItem(WIZARD_FLAG_KEY) || 'no'; } catch (_) {}
  if (done !== 'yes') runWizard();
}

function runWizard() {
  if (refusedDuringAi()) return; // its steps write sample text and a highlight to the output
  wizardState = { path: null, step: 0, selectedLines: 3, selectedColor: 'classic', selectedDisplay: null, scriptAction: null };
  wizardOverlay.style.display = 'flex';
  renderWizardStep();
}

function finishWizard(markComplete) {
  wizardOverlay.style.display = 'none';
  hideOutputHighlight();
  if (markComplete) {
    try { localStorage.setItem(WIZARD_FLAG_KEY, 'yes'); } catch (_) {}
  }
}

function renderWizardStep() {
  wizardBack.style.visibility = wizardState.step === 0 ? 'hidden' : 'visible';
  wizardNext.disabled = true;
  wizardNext.innerHTML = `<span class="lang-he">המשך</span><span class="lang-en">Next</span> →`;
  wizardBody.innerHTML = '';

  const totalSteps = wizardState.path === 'livetext' ? 4
                   : wizardState.path === 'prompter' ? 3
                   : 1;
  wizardProgress.innerHTML = '';
  for (let i = 0; i < totalSteps; i++) {
    const dot = document.createElement('div');
    dot.className = 'wizard-dot' + (i === wizardState.step ? ' active' : (i < wizardState.step ? ' done' : ''));
    wizardProgress.appendChild(dot);
  }

  if (wizardState.step === 0 && wizardState.path === null) return renderWelcome();
  if (wizardState.path === 'livetext') return renderLivetextStep();
  if (wizardState.path === 'prompter') return renderPrompterStep();
}

/* ── WELCOME ─────────────────────────────────────────── */
function renderWelcome() {
  wizardTitle.textContent = 'LiveText';
  wizardSubtitle.innerHTML = `<span class="lang-he">מה נעשה היום?</span><span class="lang-en">What are you doing today?</span>`;
  wizardBody.innerHTML = `
    <div class="wizard-cards">
      <div class="wizard-card" data-path="livetext">
        <span class="wizard-card-icon">💬</span>
        <div class="wizard-card-title"><span class="lang-he">טקסט חי</span><span class="lang-en">Live Text</span></div>
        <div class="wizard-card-desc"><span class="lang-he">תרגום חי מעל שידור</span><span class="lang-en">Type translations live over a broadcast</span></div>
      </div>
      <div class="wizard-card" data-path="prompter">
        <span class="wizard-card-icon">📜</span>
        <div class="wizard-card-title"><span class="lang-he">טלפרומפטר</span><span class="lang-en">Teleprompter</span></div>
        <div class="wizard-card-desc"><span class="lang-he">טקסט גלילה לדובר</span><span class="lang-en">Scrolling script for a speaker</span></div>
      </div>
    </div>
  `;
  wizardBody.querySelectorAll('.wizard-card').forEach(c => {
    c.addEventListener('click', () => {
      wizardBody.querySelectorAll('.wizard-card').forEach(x => x.classList.remove('selected'));
      c.classList.add('selected');
      wizardState.path = c.dataset.path;
      wizardNext.disabled = false;
    });
  });
  wizardNext.onclick = () => {
    if (!wizardState.path) return;
    if (wizardState.path === 'livetext') {
      setOutputMode('livetext');
      showOutputHighlight();
    } else {
      setOutputMode('prompter');
    }
    wizardState.step = 1;
    renderWizardStep();
  };
  wizardBack.onclick = () => {};
}

/* ── LIVETEXT PATH ───────────────────────────────────── */
function renderLivetextStep() {
  const step = wizardState.step;
  if (step === 1) return renderLivetextPosition();
  if (step === 2) return renderLivetextLines();
  if (step === 3) return renderLivetextColors();
  if (step >= 4)  return renderDone();
}

function renderLivetextPosition() {
  wizardTitle.innerHTML = `<span class="lang-he">מיקום הפלט</span><span class="lang-en">Position the Output</span>`;
  wizardSubtitle.innerHTML = `<span class="lang-he">גרור את המלבן למקום שבו תרצה שהכתוביות יופיעו</span><span class="lang-en">Drag the green box to where you want subtitles to appear</span>`;
  wizardBody.innerHTML = `
    <div class="wizard-mapper-wrap">
      <div id="wiz-zoom-bar" class="rp-zoom-bar-inner">
        <button id="wiz-zoom-out" class="rp-zoom-btn" title="Zoom out">−</button>
        <span id="wiz-zoom-label">100%</span>
        <button id="wiz-zoom-in"  class="rp-zoom-btn" title="Zoom in">+</button>
        <button id="wiz-zoom-fit" class="rp-zoom-btn rp-zoom-fit-btn" title="Fit all displays">⊡ <span class="lang-he">הכל</span><span class="lang-en">Fit</span></button>
      </div>
      <div id="wiz-mapper" class="wizard-mapper-canvas"></div>
      <div class="wizard-quick-row">
        <button class="wizard-quick-btn" data-q="lowerThird"><span class="lang-he">שליש תחתון</span><span class="lang-en">Lower Third</span></button>
        <button class="wizard-quick-btn" data-q="topStrip"><span class="lang-he">רצועה עליונה</span><span class="lang-en">Top Strip</span></button>
        <button class="wizard-quick-btn" data-q="center"><span class="lang-he">מרכז</span><span class="lang-en">Center</span></button>
        <button class="wizard-quick-btn" data-q="fullscreen"><span class="lang-he">מסך מלא</span><span class="lang-en">Fullscreen</span></button>
      </div>
      <div class="wizard-pos-grid">
        <label>X</label><input type="number" class="wiz-pos-input" id="wiz-pos-x">
        <label>Y</label><input type="number" class="wiz-pos-input" id="wiz-pos-y">
        <label>W</label><input type="number" class="wiz-pos-input" id="wiz-pos-w">
        <label>H</label><input type="number" class="wiz-pos-input" id="wiz-pos-h">
      </div>
    </div>
  `;
  initWizardMapper();
  wizardNext.disabled = false;
  wizardNext.onclick = () => { wizardState.step = 2; renderWizardStep(); };
  wizardBack.onclick = () => {
    wizardState.path = null;
    wizardState.step = 0;
    hideOutputHighlight();
    renderWizardStep();
  };
}

function initWizardMapper() {
  const wizCanvas = document.getElementById('wiz-mapper');
  if (!wizCanvas || _mapperDisplays.length === 0) return;

  // Sync _mapperOutput from the real output window position
  window.electronAPI.getOutputBounds().then(b => {
    if (b && typeof b.x === 'number') {
      _mapperOutput = { x: b.x, y: b.y, width: b.width, height: b.height };
    }
    _doInitWizardMapper(wizCanvas);
  }).catch(() => _doInitWizardMapper(wizCanvas));
}

function _doInitWizardMapper(wizCanvas) {
  if (!wizCanvas || _mapperDisplays.length === 0) return;

  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  _mapperDisplays.forEach(d => {
    minX = Math.min(minX, d.bounds.x);
    minY = Math.min(minY, d.bounds.y);
    maxX = Math.max(maxX, d.bounds.x + d.bounds.width);
    maxY = Math.max(maxY, d.bounds.y + d.bounds.height);
  });

  const virtPadX = Math.round((maxX - minX) * 0.12);
  const virtPadY = Math.round((maxY - minY) * 0.15);
  const virtMinX = minX - virtPadX;
  const virtMinY = minY - virtPadY;
  const virtMaxX = maxX + virtPadX;
  const virtMaxY = maxY + virtPadY;

  const canvasW = wizCanvas.clientWidth || 600;
  const canvasH = wizCanvas.clientHeight || 260;
  const pad = 12;
  const baseScale = Math.min((canvasW - pad*2) / (virtMaxX - virtMinX), (canvasH - pad*2) / (virtMaxY - virtMinY));

  let _wizZoom = 1.0;
  let _wizPanX = 0, _wizPanY = 0;

  const zoomLabel = document.getElementById('wiz-zoom-label');
  function updateZoomLabel() {
    if (zoomLabel) zoomLabel.textContent = `${Math.round(_wizZoom * 100)}%`;
  }
  function getScale() { return baseScale * _wizZoom; }
  function getOffX()  { return pad + (canvasW - pad*2 - (virtMaxX - virtMinX) * getScale()) / 2 + _wizPanX; }
  function getOffY()  { return pad + (canvasH - pad*2 - (virtMaxY - virtMinY) * getScale()) / 2 + _wizPanY; }

  const posX = document.getElementById('wiz-pos-x');
  const posY = document.getElementById('wiz-pos-y');
  const posW = document.getElementById('wiz-pos-w');
  const posH = document.getElementById('wiz-pos-h');

  let rect = null;

  function renderCanvas() {
    const scale = getScale(), offX = getOffX(), offY = getOffY();
    wizCanvas.innerHTML = '';
    _mapperDisplays.forEach((d, idx) => {
      const el = document.createElement('div');
      el.className = 'mapper-display' + (d.primary ? ' primary' : '');
      el.style.left   = `${offX + (d.bounds.x - virtMinX) * scale}px`;
      el.style.top    = `${offY + (d.bounds.y - virtMinY) * scale}px`;
      el.style.width  = `${d.bounds.width * scale}px`;
      el.style.height = `${d.bounds.height * scale}px`;
      el.innerHTML = `<div class="mapper-display-label">${idx+1}  ${d.bounds.width}×${d.bounds.height}</div>`;
      wizCanvas.appendChild(el);
    });
    rect = document.createElement('div');
    rect.className = 'mapper-output-rect';
    ['nw','ne','sw','se','n','s','w','e'].forEach(h => {
      const handle = document.createElement('div');
      handle.className = `handle ${h}`;
      handle.dataset.handle = h;
      rect.appendChild(handle);
    });
    wizCanvas.appendChild(rect);
    syncRect();
    attachDrag();
  }

  function syncRect() {
    if (!rect) return;
    const scale = getScale(), offX = getOffX(), offY = getOffY();
    rect.style.left   = `${offX + (_mapperOutput.x - virtMinX) * scale}px`;
    rect.style.top    = `${offY + (_mapperOutput.y - virtMinY) * scale}px`;
    rect.style.width  = `${_mapperOutput.width * scale}px`;
    rect.style.height = `${_mapperOutput.height * scale}px`;
    if (posX) posX.value = Math.round(_mapperOutput.x);
    if (posY) posY.value = Math.round(_mapperOutput.y);
    if (posW) posW.value = Math.round(_mapperOutput.width);
    if (posH) posH.value = Math.round(_mapperOutput.height);
  }

  function applyPosInputs() {
    const nx = parseFloat(posX?.value); if (!isNaN(nx)) _mapperOutput.x = nx;
    const ny = parseFloat(posY?.value); if (!isNaN(ny)) _mapperOutput.y = ny;
    const nw = parseFloat(posW?.value); if (!isNaN(nw) && nw >= 50) _mapperOutput.width = nw;
    const nh = parseFloat(posH?.value); if (!isNaN(nh) && nh >= 30) _mapperOutput.height = nh;
    syncRect();
    applyOutputToElectron();
  }
  [posX, posY, posW, posH].forEach(inp => {
    if (!inp) return;
    inp.addEventListener('input', applyPosInputs);
    inp.addEventListener('change', applyPosInputs);
    inp.addEventListener('keydown', e => { if (e.key === 'Enter') { applyPosInputs(); inp.blur(); } });
  });

  function attachDrag() {
    if (!rect) return;
    let dragging = null, startMouse = null, startOutput = null;
    let panning = false, panStart = null, panStartPX = null, panStartPY = null;
    rect.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      const handle = e.target.closest('.handle');
      dragging = handle ? handle.dataset.handle : 'move';
      startMouse = { x: e.clientX, y: e.clientY };
      startOutput = { ..._mapperOutput };
      rect.setPointerCapture(e.pointerId);
    });
    rect.addEventListener('pointermove', (e) => {
      if (!dragging) return;
      const scale = getScale();
      const dx = (e.clientX - startMouse.x) / scale;
      const dy = (e.clientY - startMouse.y) / scale;
      if (dragging === 'move') {
        _mapperOutput.x = startOutput.x + dx;
        _mapperOutput.y = startOutput.y + dy;
      } else {
        const h = dragging;
        if (h.includes('n')) { _mapperOutput.y = startOutput.y + dy; _mapperOutput.height = startOutput.height - dy; }
        if (h.includes('s')) { _mapperOutput.height = startOutput.height + dy; }
        if (h.includes('w')) { _mapperOutput.x = startOutput.x + dx; _mapperOutput.width  = startOutput.width  - dx; }
        if (h.includes('e')) { _mapperOutput.width  = startOutput.width  + dx; }
        if (_mapperOutput.width  < 50) _mapperOutput.width  = 50;
        if (_mapperOutput.height < 30) _mapperOutput.height = 30;
      }
      syncRect();
      applyOutputToElectron();
    });
    rect.addEventListener('pointerup', (e) => {
      dragging = null;
      rect.releasePointerCapture(e.pointerId);
    });
    wizCanvas.addEventListener('pointerdown', (e) => {
      if (e.target !== wizCanvas) return;
      if (e.button !== 0 && e.button !== 1) return;
      e.preventDefault();
      panning = true;
      panStart = { x: e.clientX, y: e.clientY };
      panStartPX = _wizPanX; panStartPY = _wizPanY;
      wizCanvas.setPointerCapture(e.pointerId);
      wizCanvas.style.cursor = 'grabbing';
    });
    wizCanvas.addEventListener('pointermove', (e) => {
      if (!panning) return;
      _wizPanX = panStartPX + (e.clientX - panStart.x);
      _wizPanY = panStartPY + (e.clientY - panStart.y);
      syncRect();
      const scale = getScale(), offX = getOffX(), offY = getOffY();
      wizCanvas.querySelectorAll('.mapper-display').forEach((el, idx) => {
        const d = _mapperDisplays[idx];
        if (!d) return;
        el.style.left = `${offX + (d.bounds.x - virtMinX) * scale}px`;
        el.style.top  = `${offY + (d.bounds.y - virtMinY) * scale}px`;
      });
    });
    wizCanvas.addEventListener('pointerup', () => {
      panning = false;
      wizCanvas.style.cursor = 'crosshair';
    });
  }

  wizCanvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.15 : 1 / 1.15;
    const newZoom = Math.min(8, Math.max(0.25, _wizZoom * factor));
    const rect2 = wizCanvas.getBoundingClientRect();
    const mx = e.clientX - rect2.left;
    const my = e.clientY - rect2.top;
    const oldScale = getScale();
    const newScale = baseScale * newZoom;
    _wizPanX = mx - (mx - _wizPanX) * (newScale / oldScale);
    _wizPanY = my - (my - _wizPanY) * (newScale / oldScale);
    _wizZoom = newZoom;
    updateZoomLabel();
    renderCanvas();
  }, { passive: false });

  const btnZoomIn  = document.getElementById('wiz-zoom-in');
  const btnZoomOut = document.getElementById('wiz-zoom-out');
  const btnZoomFit = document.getElementById('wiz-zoom-fit');
  if (btnZoomIn)  btnZoomIn.addEventListener('click',  () => { _wizZoom = Math.min(8, _wizZoom * 1.3); _wizPanX = 0; _wizPanY = 0; updateZoomLabel(); renderCanvas(); });
  if (btnZoomOut) btnZoomOut.addEventListener('click', () => { _wizZoom = Math.max(0.25, _wizZoom / 1.3); _wizPanX = 0; _wizPanY = 0; updateZoomLabel(); renderCanvas(); });
  if (btnZoomFit) btnZoomFit.addEventListener('click', () => { _wizZoom = 1.0; _wizPanX = 0; _wizPanY = 0; updateZoomLabel(); renderCanvas(); });

  updateZoomLabel();
  renderCanvas();

  wizCanvas.parentElement.querySelectorAll('.wizard-quick-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const primary = _mapperDisplays.find(d => d.primary) || _mapperDisplays[0];
      const b = primary.bounds;
      switch (btn.dataset.q) {
        case 'fullscreen': _mapperOutput = { x: b.x, y: b.y, width: b.width, height: b.height }; break;
        case 'lowerThird': _mapperOutput = { x: b.x + b.width*0.1, y: b.y + b.height*0.72, width: b.width*0.8, height: b.height*0.2 }; break;
        case 'topStrip':   _mapperOutput = { x: b.x + b.width*0.1, y: b.y + b.height*0.05, width: b.width*0.8, height: b.height*0.15 }; break;
        case 'center':     _mapperOutput = { x: b.x + b.width/2 - 400, y: b.y + b.height/2 - 100, width: 800, height: 200 }; break;
      }
      syncRect();
      applyOutputToElectron();
    });
  });
}

function renderLivetextLines() {
  wizardTitle.innerHTML = `<span class="lang-he">כמה שורות?</span><span class="lang-en">How Many Lines?</span>`;
  wizardSubtitle.innerHTML = `<span class="lang-he">הטקסט יתאים את עצמו לגודל התיבה</span><span class="lang-en">Text size will fit automatically to your box</span>`;
  wizardBody.innerHTML = `
    <div class="wizard-lines">
      ${[1,2,3,4].map(n => `
        <div class="wizard-line-card" data-lines="${n}">
          <div class="wizard-line-card-num">${n}</div>
          <div class="wizard-line-card-label"><span class="lang-he">שורה${n>1?'ות':''}</span><span class="lang-en">line${n>1?'s':''}</span></div>
        </div>
      `).join('')}
    </div>
  `;
  wizardBody.querySelectorAll('.wizard-line-card').forEach(c => {
    if (parseInt(c.dataset.lines, 10) === wizardState.selectedLines) c.classList.add('selected');
    c.addEventListener('click', () => {
      wizardBody.querySelectorAll('.wizard-line-card').forEach(x => x.classList.remove('selected'));
      c.classList.add('selected');
      wizardState.selectedLines = parseInt(c.dataset.lines, 10);
      applyLinesAndAutoSize();
      wizardNext.disabled = false;
    });
  });
  wizardNext.disabled = false;
  wizardNext.onclick = () => { wizardState.step = 3; renderWizardStep(); };
  wizardBack.onclick = () => { wizardState.step = 1; renderWizardStep(); };
}

function applyLinesAndAutoSize() {
  if (refusedDuringAi()) return;
  settings.maxLines = wizardState.selectedLines;
  maxLinesEl.value = wizardState.selectedLines;
  const usableH = _mapperOutput.height - (settings.padding * 2);
  const autoSize = Math.max(18, Math.floor(usableH / (wizardState.selectedLines * 1.6)));
  syncFontSize(autoSize);
  sendOverlay();
  editor.innerHTML = `<div>ברוכים הבאים לכנס — Welcome to the conference</div>`.repeat(wizardState.selectedLines);
  sendOverlay();
}

function renderLivetextColors() {
  wizardTitle.innerHTML = `<span class="lang-he">צבעים</span><span class="lang-en">Colors</span>`;
  wizardSubtitle.innerHTML = `<span class="lang-he">בחר מראה</span><span class="lang-en">Pick a look</span>`;
  wizardBody.innerHTML = `
    <div class="wizard-cards">
      <div class="wizard-card" data-color="classic">
        <span class="wizard-card-icon" style="color:#fff;background:#000;display:inline-block;padding:4px 10px;border-radius:4px">Aa</span>
        <div class="wizard-card-title"><span class="lang-he">קלאסי</span><span class="lang-en">Classic</span></div>
        <div class="wizard-card-desc"><span class="lang-he">לבן על שחור חצי שקוף</span><span class="lang-en">White on semi-transparent black</span></div>
      </div>
      <div class="wizard-card" data-color="yellow">
        <span class="wizard-card-icon" style="color:#ffeb3b;-webkit-text-stroke:1px #000">Aa</span>
        <div class="wizard-card-title"><span class="lang-he">צהוב שידור</span><span class="lang-en">Broadcast Yellow</span></div>
        <div class="wizard-card-desc"><span class="lang-he">צהוב עם מתאר שחור, רקע שקוף</span><span class="lang-en">Yellow with black stroke, transparent</span></div>
      </div>
      <div class="wizard-card" data-color="chroma">
        <span class="wizard-card-icon" style="color:#fff;background:#00ff00;display:inline-block;padding:4px 10px;border-radius:4px">Aa</span>
        <div class="wizard-card-title"><span class="lang-he">ירוק כרומה</span><span class="lang-en">Chroma Green</span></div>
        <div class="wizard-card-desc"><span class="lang-he">לבן על ירוק למפתח כרומה</span><span class="lang-en">White on solid green for chroma keying</span></div>
      </div>
    </div>
  `;
  wizardBody.querySelectorAll('.wizard-card').forEach(c => {
    if (c.dataset.color === wizardState.selectedColor) c.classList.add('selected');
    c.addEventListener('click', () => {
      wizardBody.querySelectorAll('.wizard-card').forEach(x => x.classList.remove('selected'));
      c.classList.add('selected');
      wizardState.selectedColor = c.dataset.color;
      applyWizardColorPreset(c.dataset.color);
      wizardNext.disabled = false;
    });
  });
  wizardNext.disabled = false;
  wizardNext.onclick = () => { wizardState.step = 4; renderWizardStep(); };
  wizardBack.onclick = () => { wizardState.step = 2; renderWizardStep(); };
}

function applyWizardColorPreset(name) {
  if (name === 'classic') {
    settings.textColor   = '#ffffff';
    settings.bgColor     = '#000000';
    settings.bgOpacity   = 70;
    settings.strokeColor = '#000000';
    settings.strokeWidth = 0;
  } else if (name === 'yellow') {
    settings.textColor   = '#ffeb3b';
    settings.bgColor     = '#000000';
    settings.bgOpacity   = 0;
    settings.strokeColor = '#000000';
    settings.strokeWidth = 3;
  } else if (name === 'chroma') {
    settings.textColor   = '#ffffff';
    settings.bgColor     = '#00ff00';
    settings.bgOpacity   = 100;
    settings.strokeColor = '#000000';
    settings.strokeWidth = 2;
  }
  textColorEl.value          = settings.textColor;
  bgColorEl.value            = settings.bgColor;
  bgOpacityEl.value          = settings.bgOpacity;
  bgOpacityVal.textContent   = settings.bgOpacity;
  strokeColorEl.value        = settings.strokeColor;
  strokeWidthEl.value        = settings.strokeWidth;
  strokeWidthVal.textContent = settings.strokeWidth;
  sendOverlay();
}

/* ── PROMPTER PATH ───────────────────────────────────── */
function renderPrompterStep() {
  const step = wizardState.step;
  if (step === 1) return renderPrompterDisplay();
  if (step === 2) return renderPrompterScript();
  if (step >= 3)  return renderDone();
}

function renderPrompterDisplay() {
  wizardTitle.innerHTML = `<span class="lang-he">בחר מסך יעד</span><span class="lang-en">Choose Your Output Display</span>`;
  wizardSubtitle.innerHTML = `<span class="lang-he">איפה הדובר יראה את הטקסט? (אפשר לדלג)</span><span class="lang-en">Where will the speaker read from? (optional — you can skip)</span>`;
  wizardBody.innerHTML = `
    <div class="wizard-display-list">
      ${_mapperDisplays.map((d, idx) => `
        <div class="wizard-display-card" data-id="${d.id}">
          <div class="wizard-display-thumb" style="background:linear-gradient(135deg,#1a1d24,#0a0b0f);border:1px solid var(--border)"></div>
          <div class="wizard-display-title">Display ${idx+1}${d.primary ? ' (primary)' : ''}</div>
          <div class="wizard-display-info">${d.bounds.width} × ${d.bounds.height}</div>
        </div>
      `).join('')}
    </div>
  `;
  wizardBody.querySelectorAll('.wizard-display-card').forEach(c => {
    c.addEventListener('click', () => {
      wizardBody.querySelectorAll('.wizard-display-card').forEach(x => x.classList.remove('selected'));
      c.classList.add('selected');
      wizardState.selectedDisplay = parseInt(c.dataset.id, 10);
    });
  });
  // Allow continuing without a display selected (output can be opened later)
  wizardNext.disabled = false;
  wizardNext.onclick = () => {
    if (wizardState.selectedDisplay && window.electronAPI.switchOutputMode) {
      window.electronAPI.switchOutputMode('prompter', wizardState.selectedDisplay);
    }
    wizardState.step = 2;
    renderWizardStep();
  };
  wizardBack.onclick = () => {
    wizardState.path = null;
    wizardState.step = 0;
    renderWizardStep();
  };
}

function renderPrompterScript() {
  wizardTitle.innerHTML = `<span class="lang-he">הוסף טקסט</span><span class="lang-en">Get Your Script In</span>`;
  wizardSubtitle.innerHTML = `<span class="lang-he">אפשר לדלג ולהתחיל לכתוב אחר כך</span><span class="lang-en">You can skip and start typing later</span>`;
  wizardBody.innerHTML = `
    <div class="wizard-script-options">
      <div class="wizard-card" data-action="type">
        <span class="wizard-card-icon">✍</span>
        <div class="wizard-card-title"><span class="lang-he">הקלד חי</span><span class="lang-en">Type It Live</span></div>
        <div class="wizard-card-desc"><span class="lang-he">התחל עם עורך ריק</span><span class="lang-en">Start with an empty editor</span></div>
      </div>
      <div class="wizard-card" data-action="import">
        <span class="wizard-card-icon">📄</span>
        <div class="wizard-card-title"><span class="lang-he">ייבוא Word</span><span class="lang-en">Import Word</span></div>
        <div class="wizard-card-desc"><span class="lang-he">טען קובץ ‎.docx</span><span class="lang-en">Load a .docx file</span></div>
      </div>
    </div>
    <div id="wizard-import-status" style="margin-top:12px;text-align:center;font-size:13px;color:var(--text-dim);min-height:18px"></div>
  `;
  const statusEl = wizardBody.querySelector('#wizard-import-status');
  const refusedHtml = '<span class="lang-he">עצרו את תמלול ה-AI קודם</span><span class="lang-en">Stop AI captions first</span>';
  wizardBody.querySelectorAll('.wizard-card').forEach(c => {
    c.addEventListener('click', async () => {
      wizardBody.querySelectorAll('.wizard-card').forEach(x => x.classList.remove('selected'));
      c.classList.add('selected');
      wizardState.scriptAction = c.dataset.action;
      wizardNext.disabled = false;
      if (c.dataset.action === 'import') {
        if (refusedDuringAi()) {
          if (statusEl) statusEl.innerHTML = refusedHtml;
          c.classList.remove('selected');
          wizardState.scriptAction = null;
          wizardNext.disabled = true;
          return;
        }
        if (statusEl) statusEl.textContent = '…';
        try {
          const res = await window.electronAPI.importDocx();
          if (res && res.success && refusedDuringAi()) { // AI started while the file dialog was open
            if (statusEl) statusEl.innerHTML = refusedHtml;
          } else if (res && res.success) {
            const cleanHtml = sanitizeImportedHTML(res.html || '');
            _virtualContent = cleanHtml;
            if (virtualDoc) virtualDoc.innerHTML = cleanHtml;
            if (prompterInlineEditor) prompterInlineEditor.innerHTML = cleanHtml;
            editor.innerHTML = cleanHtml;
            editor.dispatchEvent(new Event('input', { bubbles: true }));
            rewrapAllEditorLines();
            sendOverlay();
            broadcastToEditWindow();
            if (statusEl) statusEl.textContent = res.filename ? `✓ ${res.filename}` : '✓ Imported';
          } else if (res && res.canceled) {
            if (statusEl) statusEl.textContent = '';
            c.classList.remove('selected');
            wizardState.scriptAction = null;
            wizardNext.disabled = true;
          } else {
            if (statusEl) statusEl.textContent = '✗ ' + ((res && res.error) || 'Import failed');
          }
        } catch (err) {
          if (statusEl) statusEl.textContent = '✗ ' + err.message;
        }
      } else if (statusEl) {
        statusEl.textContent = '';
      }
    });
  });
  wizardNext.onclick = () => {
    wizardState.step = 3;
    renderWizardStep();
  };
  wizardBack.onclick = () => { wizardState.step = 1; renderWizardStep(); };
}

/* ── DONE ────────────────────────────────────────────── */
function renderDone() {
  wizardTitle.innerHTML = `<span class="lang-he">הכול מוכן</span><span class="lang-en">You're All Set</span>`;
  wizardSubtitle.innerHTML = '';
  wizardBody.innerHTML = `
    <div class="wizard-done-icon">✨</div>
    <div class="wizard-done-text">
      <span class="lang-he">תוכל לשנות את כל ההגדרות בכל עת מלוח הבקרה. הפעל שוב את המדריך מתפריט LiveText.</span>
      <span class="lang-en">You can change any setting from the control panel at any time. Re-run this guide from the LiveText menu.</span>
    </div>
  `;
  wizardBack.onclick = () => {
    wizardState.step = wizardState.path === 'livetext' ? 3 : 2;
    renderWizardStep();
  };
  wizardNext.disabled = false;
  wizardNext.innerHTML = `<span class="lang-he">התחל</span><span class="lang-en">Start</span> →`;
  wizardNext.onclick = () => finishWizard(true);
}

/* ── Output highlight overlay ───────────────────────── */
function showOutputHighlight() {
  if (refusedDuringCaptions()) return; // the highlight would replace the captions on air
  window.electronAPI.sendOverlay({
    highlightMode: true,
    text: `<div style="text-align:center; font-size:0.7em; letter-spacing:0.1em; opacity:0.85">⬇ LIVETEXT OUTPUT ⬇</div>`,
    fontFamily: 'Heebo',
    fontSize: 48,
    textColor: '#00e5a0',
    bold: true,
    italic: false,
    underline: false,
    textAlign: 'center',
    direction: 'ltr',
    strokeColor: '#000000',
    strokeWidth: 3,
    bgColor: '#00e5a0',
    bgOpacity: 15,
    padding: 20,
    maxLines: 1
  });
}

function hideOutputHighlight() {
  sendOverlay();
}

/* ── Skip link ───────────────────────────────────────── */
wizardSkip.addEventListener('click', (e) => {
  e.preventDefault();
  finishWizard(true);
});

/* ── Re-run from menu (called via IPC) ──────────────── */
if (window.electronAPI && window.electronAPI.onRunWizard) {
  window.electronAPI.onRunWizard(() => {
    try { localStorage.removeItem(WIZARD_FLAG_KEY); } catch (_) {}
    runWizard();
  });
}

/* ═══════════════════════════════════════════════════════
   FIND BAR  (Ctrl+F)
   Highlights all matches inline in the editor, navigates
   between them. Marks are stripped before any output send.
═══════════════════════════════════════════════════════ */

let _findMatches      = [];
let _findCurrentIdx   = -1;
let _findHighlighting = false; // suppresses input-event re-entry

const findBarEl    = document.getElementById('find-bar');
const findInputEl  = document.getElementById('find-input');
const findCountEl  = document.getElementById('find-count');
const findPrevBtn  = document.getElementById('find-prev');
const findNextBtn  = document.getElementById('find-next');
const findCloseBtn = document.getElementById('find-close');

function openFind() {
  if (!findBarEl) return;
  findBarEl.style.display = 'flex';
  findInputEl.focus();
  findInputEl.select();
  runFind(findInputEl.value);
}

function closeFind() {
  if (!findBarEl) return;
  findBarEl.style.display = 'none';
  clearFindMarks();
  _findMatches    = [];
  _findCurrentIdx = -1;
  updateFindCount();
}

/** Remove all <mark> wrappers and merge text nodes back */
function clearFindMarks() {
  _findHighlighting = true;
  editor.querySelectorAll('mark.lt-find-match').forEach(mark => {
    const parent = mark.parentNode;
    while (mark.firstChild) parent.insertBefore(mark.firstChild, mark);
    mark.remove();
  });
  editor.normalize();
  _findHighlighting = false;
}

function runFind(query) {
  clearFindMarks();
  _findMatches    = [];
  _findCurrentIdx = -1;

  if (!query) { updateFindCount(); return; }

  const queryLower = query.toLowerCase();
  const walker = document.createTreeWalker(editor, NodeFilter.SHOW_TEXT, null);
  const textNodes = [];
  while (walker.nextNode()) textNodes.push(walker.currentNode);

  _findHighlighting = true;
  for (const node of textNodes) {
    const text      = node.textContent;
    const textLower = text.toLowerCase();
    let lastIdx = 0;
    const parts = [];
    let idx;
    while ((idx = textLower.indexOf(queryLower, lastIdx)) !== -1) {
      if (idx > lastIdx) parts.push(document.createTextNode(text.slice(lastIdx, idx)));
      const mark = document.createElement('mark');
      mark.className   = 'lt-find-match';
      mark.textContent = text.slice(idx, idx + query.length);
      parts.push(mark);
      _findMatches.push(mark);
      lastIdx = idx + query.length;
    }
    if (parts.length === 0) continue;
    if (lastIdx < text.length) parts.push(document.createTextNode(text.slice(lastIdx)));
    const parent = node.parentNode;
    for (const part of parts) parent.insertBefore(part, node);
    node.remove();
  }
  _findHighlighting = false;

  if (_findMatches.length > 0) {
    _findCurrentIdx = 0;
    activateFindMatch(0);
  } else {
    updateFindCount();
  }
}

function activateFindMatch(idx) {
  _findMatches.forEach(m => m.classList.remove('lt-find-match-active'));
  if (idx < 0 || idx >= _findMatches.length) return;
  _findCurrentIdx = idx;
  _findMatches[idx].classList.add('lt-find-match-active');
  _findMatches[idx].scrollIntoView({ behavior: 'smooth', block: 'center' });
  updateFindCount();
}

function goFindNext() {
  if (!_findMatches.length) return;
  activateFindMatch((_findCurrentIdx + 1) % _findMatches.length);
}

function goFindPrev() {
  if (!_findMatches.length) return;
  activateFindMatch((_findCurrentIdx - 1 + _findMatches.length) % _findMatches.length);
}

function updateFindCount() {
  if (!findCountEl) return;
  if (_findMatches.length === 0) {
    findCountEl.textContent = (findInputEl && findInputEl.value) ? '0 / 0' : '';
  } else {
    findCountEl.textContent = `${_findCurrentIdx + 1} / ${_findMatches.length}`;
  }
}

if (findInputEl) {
  findInputEl.addEventListener('input', () => runFind(findInputEl.value));
  findInputEl.addEventListener('keydown', (e) => {
    if (e.key === 'Enter')  { e.preventDefault(); e.shiftKey ? goFindPrev() : goFindNext(); }
    if (e.key === 'Escape') { e.preventDefault(); closeFind(); editor.focus(); }
  });
}
if (findNextBtn)  findNextBtn.addEventListener('click',  goFindNext);
if (findPrevBtn)  findPrevBtn.addEventListener('click',  goFindPrev);
if (findCloseBtn) findCloseBtn.addEventListener('click', () => { closeFind(); editor.focus(); });

const btnFind = document.getElementById('btn-find');
if (btnFind) btnFind.addEventListener('click', openFind);

// Document-level Ctrl+F so the shortcut works regardless of which element has focus
document.addEventListener('keydown', (e) => {
  if (LtMacKeys.modKey(e) && e.key === 'f') {
    // Don't intercept if focus is inside the find input itself
    if (document.activeElement === findInputEl) return;
    e.preventDefault();
    openFind();
  }
});

/* Trigger the wizard at startup — always show it so user picks mode */
setTimeout(runWizard, 200);

/* ═══════════════════════════════════════════════════════
   PROJECT SAVE / LOAD (.ltproj)
   Captures HTML (with markers), settings, view state.
═══════════════════════════════════════════════════════ */
const PROJECT_VERSION = 1;

function buildProject() {
  // Make sure virtualDoc is up to date with what the user is editing
  if (settings.outputMode === 'prompter' && prompterInlineEditor) {
    _virtualContent = prompterInlineEditor.innerHTML;
    if (virtualDoc) virtualDoc.innerHTML = _virtualContent;
  }
  return {
    version:       PROJECT_VERSION,
    savedAt:       new Date().toISOString(),
    settings:      (typeof getSettingsSnapshot === 'function') ? getSettingsSnapshot() : { ...settings },
    editorHtml:    editor ? editor.innerHTML : '',
    virtualHtml:   virtualDoc ? virtualDoc.innerHTML : '',
    markerCounter: (typeof markerCounter !== 'undefined') ? markerCounter : 0,
    aiNames:       aiLoaded() ? LtAi.getNames() : undefined // left out without AI, so opening keeps the names
  };
}

async function saveProject() {
  if (!window.electronAPI || !window.electronAPI.saveProject) {
    return { success: false, error: 'IPC not available' };
  }
  const project = buildProject();
  const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
  return window.electronAPI.saveProject({
    project,
    filename: `livetext-${stamp}`
  });
}

function applyProject(project) {
  if (!project || typeof project !== 'object') return;
  if (refusedDuringAi()) return; // the whole project is refused, AI names included

  // Settings first so editor styling matches
  if (project.settings && typeof applySettingsSnapshot === 'function') {
    applySettingsSnapshot(project.settings);
  }

  // Restore editor + virtual doc HTML (with marker spans intact)
  if (typeof project.editorHtml === 'string') {
    editor.innerHTML = project.editorHtml;
  }
  if (typeof project.virtualHtml === 'string' && virtualDoc) {
    _virtualContent = project.virtualHtml;
    virtualDoc.innerHTML = _virtualContent;
    if (prompterInlineEditor) prompterInlineEditor.innerHTML = _virtualContent;
  } else if (typeof project.editorHtml === 'string' && virtualDoc) {
    _virtualContent = project.editorHtml;
    virtualDoc.innerHTML = _virtualContent;
    if (prompterInlineEditor) prompterInlineEditor.innerHTML = _virtualContent;
  }

  // Keep marker IDs unique going forward
  if (typeof project.markerCounter === 'number' && typeof markerCounter !== 'undefined') {
    try { markerCounter = Math.max(markerCounter, project.markerCounter); } catch (_) {}
  }

  // Names for the show's AI captions (projects saved before AI captions have none)
  if (Array.isArray(project.aiNames) && aiLoaded()) LtAi.setNames(project.aiNames);

  // Refresh derived UI
  if (typeof renderMarkerList === 'function') renderMarkerList();
  if (typeof renderEditorPreview === 'function') renderEditorPreview();
  rewrapAllEditorLines();
  editor.dispatchEvent(new Event('input', { bubbles: true }));
  sendOverlay();
  if (typeof broadcastToEditWindow === 'function') broadcastToEditWindow();
}

/* ═══════════════════════════════════════════════════════
   QUIT CONFIRMATION
   When the OS asks to close the control window, main.js
   intercepts and asks us to prompt the user.
═══════════════════════════════════════════════════════ */
(function setupQuitConfirm() {
  if (!window.electronAPI || !window.electronAPI.onConfirmQuit) return;
  const modal       = document.getElementById('quit-modal');
  const btnSave     = document.getElementById('quit-save');
  const btnSaveWord = document.getElementById('quit-save-word');
  const btnDiscard  = document.getElementById('quit-discard');
  const btnCancel   = document.getElementById('quit-cancel');
  const statusEl    = document.getElementById('quit-modal-status');
  if (!modal) return;

  function setBusy(busy) {
    [btnSave, btnSaveWord, btnDiscard, btnCancel].forEach(b => { if (b) b.disabled = busy; });
  }

  function openModal() {
    statusEl.textContent = '';
    statusEl.className   = 'quit-modal-status';
    setBusy(false);
    modal.style.display = 'flex';
  }
  function closeModal() { modal.style.display = 'none'; }

  function getEditorPlainText() {
    const src = (settings.outputMode === 'prompter' && virtualDoc) ? virtualDoc : editor;
    const clone = src.cloneNode(true);
    clone.querySelectorAll('.livetext-marker').forEach(m => m.remove());
    clone.querySelectorAll('br').forEach(br => br.replaceWith('\n'));
    clone.querySelectorAll('p, div, h1, h2, h3, h4, h5, h6, li').forEach(el => {
      el.appendChild(document.createTextNode('\n'));
    });
    return (clone.innerText || clone.textContent || '').replace(/\n{3,}/g, '\n\n').trim();
  }

  btnCancel.addEventListener('click', closeModal);

  btnDiscard.addEventListener('click', () => {
    closeModal();
    window.electronAPI.quitNow();
  });

  btnSave.addEventListener('click', async () => {
    setBusy(true);
    statusEl.className   = 'quit-modal-status';
    statusEl.textContent = 'שומר פרויקט... / Saving project...';
    try {
      const res = await saveProject();
      if (res && res.success) {
        statusEl.textContent = 'נשמר. יוצא... / Saved. Quitting...';
        setTimeout(() => window.electronAPI.quitNow(), 500);
      } else {
        setBusy(false);
        statusEl.className   = 'quit-modal-status error';
        statusEl.textContent = 'השמירה בוטלה / Save cancelled';
      }
    } catch (err) {
      setBusy(false);
      statusEl.className   = 'quit-modal-status error';
      statusEl.textContent = 'שגיאה: ' + err.message;
    }
  });

  if (btnSaveWord) btnSaveWord.addEventListener('click', async () => {
    setBusy(true);
    statusEl.className   = 'quit-modal-status';
    statusEl.textContent = 'מייצא ל-Word... / Exporting Word...';
    try {
      const content = LtQuitExport.wordText({
        log:    sessionLog,
        phrase: aiLoaded() ? LtAi.openPhrase() : '',
        text:   getEditorPlainText()
      });
      if (!content) {
        statusEl.textContent = 'אין תוכן לייצא — יציאה / Nothing to export — quitting';
        setTimeout(() => window.electronAPI.quitNow(), 600);
        return;
      }
      const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
      const res = await window.electronAPI.exportSession({
        content,
        format:   'docx',
        filename: `livetext-${stamp}`
      });
      if (res && res.success) {
        statusEl.textContent = 'יוצא. יוצא... / Exported. Quitting...';
        setTimeout(() => window.electronAPI.quitNow(), 500);
      } else {
        setBusy(false);
        statusEl.className   = 'quit-modal-status error';
        statusEl.textContent = 'הייצוא בוטל / Export cancelled';
      }
    } catch (err) {
      setBusy(false);
      statusEl.className   = 'quit-modal-status error';
      statusEl.textContent = 'שגיאה: ' + err.message;
    }
  });

  document.addEventListener('keydown', (e) => {
    if (modal.style.display !== 'none' && e.key === 'Escape') {
      e.preventDefault();
      closeModal();
    }
  });

  window.electronAPI.onConfirmQuit(openModal);
})();

/* ═══════════════════════════════════════════════════════
   PREVIEW VIEW CONTROLS — zoom/pan the prompter preview
   without affecting the live output.
═══════════════════════════════════════════════════════ */
(function setupPreviewViewControls() {
  const btnIn    = document.getElementById('preview-zoom-in');
  const btnOut   = document.getElementById('preview-zoom-out');
  const btnReset = document.getElementById('preview-view-reset');

  if (btnIn)    btnIn.addEventListener('click',    () => setPreviewViewZoom(_previewViewZoom * 1.25));
  if (btnOut)   btnOut.addEventListener('click',   () => setPreviewViewZoom(_previewViewZoom / 1.25));
  if (btnReset) btnReset.addEventListener('click', resetPreviewView);

  // Mouse wheel = zoom around cursor (only in prompter mode)
  editor.addEventListener('wheel', (e) => {
    if (settings.outputMode !== 'prompter') return;
    e.preventDefault();
    const rect = editor.getBoundingClientRect();
    const ax = e.clientX - rect.left;
    const ay = e.clientY - rect.top;
    const factor = e.deltaY < 0 ? 1.1 : 1 / 1.1;
    setPreviewViewZoom(_previewViewZoom * factor, ax, ay);
  }, { passive: false });

  // Drag to pan
  let dragging = false;
  let startX = 0, startY = 0, startPanX = 0, startPanY = 0;
  editor.addEventListener('mousedown', (e) => {
    if (settings.outputMode !== 'prompter') return;
    if (e.button !== 0) return;
    // Ignore clicks on overlay UI
    if (e.target.closest('#preview-view-controls') || e.target.closest('#editor-preview-badge')) return;
    dragging = true;
    startX = e.clientX; startY = e.clientY;
    startPanX = _previewPanX; startPanY = _previewPanY;
    editor.classList.add('preview-panning');
    e.preventDefault();
  });
  window.addEventListener('mousemove', (e) => {
    if (!dragging) return;
    _previewPanX = startPanX + (e.clientX - startX);
    _previewPanY = startPanY + (e.clientY - startY);
    renderEditorPreview();
  });
  window.addEventListener('mouseup', () => {
    if (!dragging) return;
    dragging = false;
    editor.classList.remove('preview-panning');
  });

  // Reset preview view whenever output mode toggles, so the next entry starts clean
  // (preview is hidden in livetext mode anyway).
  document.addEventListener('outputmodechange', resetPreviewView);
})();

/* ═══════════════════════════════════════════════════════
   "MOVE OUTPUT HERE" — right-click context menu on the
   text editor. Scrolls the live output to the click point
   without inserting a permanent marker.
═══════════════════════════════════════════════════════ */
(function setupMoveOutputMenu() {
  const menu = document.getElementById('lt-context-menu');
  if (!menu) return;
  const moveBtn = menu.querySelector('button[data-action="move-output"]');
  let pending = null; // { targetEl, range, hadSelection }

  function hide() {
    menu.style.display = 'none';
    pending = null;
  }

  // Find the top-level child block of `targetEl` whose vertical center is
  // closest to `y`. Used as a fallback when caretRangeFromPoint can't resolve
  // the click (e.g. user clicked in line-spacing gap or block padding).
  function nearestBlockByY(targetEl, y) {
    let best = null;
    let bestDist = Infinity;
    for (const child of targetEl.children) {
      const r = child.getBoundingClientRect();
      if (r.height === 0) continue;
      // Distance from y to the child's vertical extent (0 if y is inside)
      const d = (y < r.top) ? (r.top - y)
              : (y > r.bottom) ? (y - r.bottom)
              : 0;
      if (d < bestDist) { bestDist = d; best = child; if (d === 0) break; }
    }
    return best;
  }

  function caretRangeAt(x, y, targetEl) {
    let range = null;
    if (document.caretRangeFromPoint) {
      range = document.caretRangeFromPoint(x, y);
    } else if (document.caretPositionFromPoint) {
      const p = document.caretPositionFromPoint(x, y);
      if (p) {
        range = document.createRange();
        range.setStart(p.offsetNode, p.offset);
        range.collapse(true);
      }
    }
    if (range && targetEl.contains(range.startContainer)) return range;

    // Fallback 1: pick the block nearest the click Y and place caret at its end
    const block = nearestBlockByY(targetEl, y);
    range = document.createRange();
    if (block) {
      range.selectNodeContents(block);
      range.collapse(false);
      return range;
    }
    // Fallback 2 (truly empty editor): caret at end of editor
    range.selectNodeContents(targetEl);
    range.collapse(false);
    return range;
  }

  // Capture the *real* selection if one exists in the target editor.
  // Falls back to a collapsed caret at the click point.
  function captureSelectionAt(x, y, targetEl) {
    const sel = window.getSelection();
    if (sel && sel.rangeCount && targetEl.contains(sel.anchorNode) && targetEl.contains(sel.focusNode)) {
      const r = sel.getRangeAt(0);
      if (!r.collapsed) return { range: r.cloneRange(), hadSelection: true };
    }
    return { range: caretRangeAt(x, y, targetEl), hadSelection: false };
  }

  function show(e, targetEl) {
    e.preventDefault();
    const cap = captureSelectionAt(e.clientX, e.clientY, targetEl);
    pending = { targetEl, range: cap.range, hadSelection: cap.hadSelection };

    menu.querySelectorAll('button[data-needs-selection="1"]').forEach(btn => {
      btn.disabled = !cap.hadSelection;
    });

    menu.style.display = 'block';
    menu.style.left = `${e.clientX}px`;
    menu.style.top  = `${e.clientY}px`;
    requestAnimationFrame(() => {
      const r = menu.getBoundingClientRect();
      if (r.right  > window.innerWidth)  menu.style.left = `${window.innerWidth  - r.width  - 4}px`;
      if (r.bottom > window.innerHeight) menu.style.top  = `${window.innerHeight - r.height - 4}px`;
    });
  }

  function moveOutputToPending() {
    if (!pending) return;
    const { targetEl, range } = pending;
    const TMP_ID = '__lt_tmp_jump__';

    // Clean any stale temp anchors anywhere
    document.querySelectorAll(`.livetext-marker[data-marker-id="${TMP_ID}"]`).forEach(n => n.remove());

    const tmp = document.createElement('span');
    tmp.className = 'livetext-marker';
    tmp.dataset.markerId    = TMP_ID;
    tmp.dataset.markerLabel = '';
    tmp.style.cssText = 'display:inline;font-size:0;line-height:0;width:0;height:0;overflow:hidden;';

    try {
      const r = range.cloneRange();
      r.collapse(true);
      r.insertNode(tmp);
    } catch (_) {
      targetEl.appendChild(tmp);
    }

    if (settings.outputMode === 'prompter') {
      // Mirror prompter editor → virtual doc, jump, then strip temps.
      _virtualContent = prompterInlineEditor.innerHTML;
      virtualDoc.innerHTML = _virtualContent;
      jumpOutputToMarker(TMP_ID);
      prompterInlineEditor.querySelectorAll(`.livetext-marker[data-marker-id="${TMP_ID}"]`).forEach(n => n.remove());
      virtualDoc.querySelectorAll(`.livetext-marker[data-marker-id="${TMP_ID}"]`).forEach(n => n.remove());
      _virtualContent = virtualDoc.innerHTML;
      renderEditorPreview();
    } else {
      jumpOutputToMarker(TMP_ID);
      editor.querySelectorAll(`.livetext-marker[data-marker-id="${TMP_ID}"]`).forEach(n => n.remove());
      // NOTE: do NOT call sendOverlay() here. jumpOutputToMarker already set
      // livePageIndex and pushed the slice. A second sendOverlay would just
      // re-render the same page (or worse, race with other state) and was the
      // source of "hit-and-miss" jumps in livetext mode.
    }
  }

  if (moveBtn) moveBtn.addEventListener('click', () => {
    moveOutputToPending();
    hide();
  });

  // Prevent menu buttons from stealing focus from the editor on mousedown.
  // Without this, execCommand('cut'/'copy') runs against the focused button
  // (no selection) and silently does nothing.
  menu.querySelectorAll('button').forEach(btn => {
    btn.addEventListener('mousedown', (e) => e.preventDefault());
  });

  // Wire the rest of the context-menu actions
  menu.querySelectorAll('button[data-action]').forEach(btn => {
    const action = btn.dataset.action;
    if (action === 'move-output') return; // handled above
    btn.addEventListener('click', async () => {
      if (!pending) { hide(); return; }
      const { targetEl, range, hadSelection } = pending;

      // Restore the selection (real selection or caret) inside targetEl.
      try {
        targetEl.focus();
        const sel = window.getSelection();
        sel.removeAllRanges();
        sel.addRange(range);
      } catch (_) {}

      try {
        if (action === 'cut' || action === 'copy') {
          if (!hadSelection) { hide(); return; }
          const html = (() => {
            try {
              const div = document.createElement('div');
              div.appendChild(range.cloneContents());
              return div.innerHTML;
            } catch (_) { return ''; }
          })();
          const text = range.toString();
          // Try the async clipboard API first (more reliable in Electron)
          let ok = false;
          if (navigator.clipboard && window.ClipboardItem) {
            try {
              await navigator.clipboard.write([new ClipboardItem({
                'text/plain': new Blob([text], { type: 'text/plain' }),
                'text/html':  new Blob([html], { type: 'text/html'  })
              })]);
              ok = true;
            } catch (_) {}
          }
          if (!ok && navigator.clipboard && navigator.clipboard.writeText) {
            try { await navigator.clipboard.writeText(text); ok = true; } catch (_) {}
          }
          if (!ok) document.execCommand('copy');
          if (action === 'cut') {
            // Remove the selected content from the editor
            range.deleteContents();
          }
        } else if (action === 'paste') {
          let pasted = false;
          if (navigator.clipboard && navigator.clipboard.readText) {
            try {
              const text = await navigator.clipboard.readText();
              if (text != null) {
                document.execCommand('insertText', false, text);
                pasted = true;
              }
            } catch (_) {}
          }
          if (!pasted) document.execCommand('paste');
        } else if (action === 'set-marker') {
          insertMarker();
        } else if (action === 'highlight') {
          if (!hadSelection) { hide(); return; }
          // Apply highlight directly so we don't refocus the wrong editor.
          // Default highlight: white box with black text.
          document.execCommand('styleWithCSS', false, true);
          document.execCommand('hiliteColor', false, '#ffffff');
          document.execCommand('foreColor',   false, '#000000');
        }
      } catch (err) {
        console.warn('[context-menu]', action, err);
      }

      // Trigger downstream updates
      targetEl.dispatchEvent(new Event('input', { bubbles: true }));
      hide();
    });
  });

  editor.addEventListener('contextmenu', (e) => {
    if (settings.outputMode !== 'livetext') return;
    show(e, editor);
  });
  if (prompterInlineEditor) {
    prompterInlineEditor.addEventListener('contextmenu', (e) => {
      if (settings.outputMode !== 'prompter') return;
      show(e, prompterInlineEditor);
    });
  }

  document.addEventListener('mousedown', (e) => {
    if (menu.style.display !== 'none' && !menu.contains(e.target)) hide();
  });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') hide(); });
  window.addEventListener('blur', hide);
  window.addEventListener('resize', hide);
})();
