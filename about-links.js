'use strict';
// The support links of the About window: where they lead and what they say in each interface
// language. The wording of `line` and `donate` is the support card on onque.io. Nothing here opens
// anything: about.js opens a link when it is clicked. UMD: module.exports in Node,
// globalThis.LtAboutLinks in the browser.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.LtAboutLinks = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const DONATE_URL = 'https://ko-fi.com/emmanuelferron';
  const ISSUES_URL = 'https://github.com/OnQue-Tools/LiveText/issues';
  const SUPPORT_MAIL = 'support@onque.io';
  const MAIL_URL = 'mailto:' + SUPPORT_MAIL;

  const TEXT = {
    en: {
      line: 'Free to use. If it saved your show, help me build the next one.',
      donate: 'Support these tools',
      request: 'Request a feature or report a problem'
    },
    he: {
      line: 'חינם לשימוש. אם זה הציל לך את המופע, אפשר לעזור לי לבנות את הכלי הבא.',
      donate: 'לתמוך בכלים האלה',
      request: 'לבקש תכונה או לדווח על בעיה'
    },
    de: {
      line: 'Kostenlos. Wenn es deine Show gerettet hat, hilf mir, das nächste Tool zu bauen.',
      donate: 'Diese Tools unterstützen',
      request: 'Funktion wünschen oder Problem melden'
    },
    es: {
      line: 'Gratis. Si te salvó el show, ayúdame a crear la próxima herramienta.',
      donate: 'Apoya estas herramientas',
      request: 'Pedir una función o informar de un problema'
    },
    fr: {
      line: "Gratuit. S'il a sauvé votre show, aidez-moi à créer le prochain outil.",
      donate: 'Soutenir ces outils',
      request: 'Demander une fonction ou signaler un problème'
    },
    it: {
      line: 'Gratis. Se ti ha salvato lo show, aiutami a creare il prossimo strumento.',
      donate: 'Sostieni questi strumenti',
      request: 'Richiedi una funzione o segnala un problema'
    },
    nl: {
      line: 'Gratis te gebruiken. Heeft het je show gered? Help me dan de volgende tool te bouwen.',
      donate: 'Steun deze tools',
      request: 'Vraag een functie aan of meld een probleem'
    },
    pt: {
      line: 'Grátis. Se salvou o seu show, ajude-me a criar a próxima ferramenta.',
      donate: 'Apoie estas ferramentas',
      request: 'Pedir um recurso ou relatar um problema'
    }
  };

  // The texts for an interface language; English for one this list does not have.
  const aboutText = (lang) => (Object.prototype.hasOwnProperty.call(TEXT, lang) ? TEXT[lang] : TEXT.en);

  return { DONATE_URL, ISSUES_URL, SUPPORT_MAIL, MAIL_URL, TEXT, aboutText };
});
