import { h, signal } from "./framework";

const texte = "Un mini Topcoat."; // variable serveur, capturée et envoyée en JSON

export const Aide = () => {
  const ouvert = signal(false);
  return (
    <div>
      <button onClick={(e) => ouvert.set(!ouvert.get())}>C'est quoi ?</button>
      <p hidden={() => !ouvert.get()} text={() => texte}></p>
    </div>
  );
};
