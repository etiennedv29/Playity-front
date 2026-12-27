import styles from "../styles/TouchControls.module.css"

// Contrôles tactiles. La flèche du bas fonctionne en "maintenu" : tant que le doigt reste posé, la pièce descend vite.
// Le bouton de chute immédiate est volontairement séparé des flèches pour éviter de l'appuyer par erreur
export default function TouchControls({
  onMoveLeft,
  onMoveRight,
  onRotate,
  onSoftDropStart,
  onSoftDropStop,
  onDrop,
}) {
  return (
    <div className={styles.touchControls}>
      <div className={styles.upRow}>
        <button onClick={onRotate}>⬆️</button>
      </div>
      <div className={styles.bottomRow}>
        <button onClick={onMoveLeft}>⬅️</button>
        <button
          className={styles.holdButton}
          onPointerDown={onSoftDropStart}
          onPointerUp={onSoftDropStop}
          onPointerLeave={onSoftDropStop}
          onPointerCancel={onSoftDropStop}
          onContextMenu={(e) => e.preventDefault()}
        >
          ⬇️
        </button>
        <button onClick={onMoveRight}>➡️</button>
      </div>
      <div className={styles.dropRow}>
        <button className={styles.dropButton} onClick={onDrop}>⏬ Chute</button>
      </div>
    </div>
  );
}
