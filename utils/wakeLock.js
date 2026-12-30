// Sur téléphone, un écran qui s'éteint fait couper la connexion du joueur (il sort alors de la partie).
// Ce fichier demande au navigateur de garder l'écran allumé. Ce n'est pas pris en charge par tous les navigateurs :
// dans ce cas, ou si le navigateur refuse (économie de batterie par exemple), on joue simplement sans.

/**
 * Garde l'écran allumé jusqu'à l'appel de la fonction retournée.
 * Le navigateur libère le verrou quand l'onglet n'est plus visible : on le redemande quand le joueur revient
 *
 * @returns la fonction à appeler pour arrêter de garder l'écran allumé
 */
export const keepScreenAwake = () => {
  let wakeLock = null; // le verrou accordé par le navigateur
  let isStopped = false; // true quand on n'a plus besoin de garder l'écran allumé

  const requestWakeLock = async () => {
    // Pas pris en charge, ou verrou déjà actif : rien à faire
    if (!("wakeLock" in navigator) || (wakeLock && !wakeLock.released)) {
      return;
    }

    try {
      const newWakeLock = await navigator.wakeLock.request("screen");
      if (isStopped) {
        // La partie s'est terminée pendant la demande : on libère tout de suite le verrou
        newWakeLock.release();
        return;
      }
      wakeLock = newWakeLock;
    } catch (error) {
      console.log("Écran non maintenu allumé :", error.message);
    }
  };

  const handleVisibilityChange = () => {
    if (document.visibilityState === "visible") {
      requestWakeLock();
    }
  };

  requestWakeLock();
  document.addEventListener("visibilitychange", handleVisibilityChange);

  return () => {
    isStopped = true;
    document.removeEventListener("visibilitychange", handleVisibilityChange);
    if (wakeLock) {
      wakeLock.release();
    }
  };
};
