import React, { useEffect, useRef, useState } from "react";
import { useSelector } from "react-redux";
import styles from "../styles/Multitris.module.css";
import Modal from "antd/lib/modal";
import { useRouter } from "next/router";
import TouchControls from "./TouchControls";
import {
  applyAction,
  buildDisplayGrid,
  getDropPosition,
  isOnFixedGround,
} from "../utils/multitrisPrediction";
import { keepScreenAwake } from "../utils/wakeLock";

// Toute la logique du jeu (déplacements, collisions, pièces, lignes, scores, fin de partie) est portée par le back.
// Ce composant ne fait que : afficher la grille reçue, et envoyer au back les actions du joueur (gauche, droite, bas, rotation)
// Pour que le jeu ne soit pas ralenti par la distance avec le back, la pièce du joueur est déplacée tout de suite à l'écran
// (prédiction), puis recalée sur ce que le back confirme. Si le back refuse un mouvement, la pièce revient à sa vraie place
// Il affiche aussi la pièce "fantôme" (où la pièce va atterrir) et les prochaines pièces du joueur, envoyées par le back

const MAX_PENDING_ACTIONS = 50; // on garde au maximum 50 actions en attente de confirmation par le back
const SOFT_DROP_INTERVAL = 60; // descente rapide : un pas toutes les 60 ms tant que la flèche bas reste appuyée

function Multitris(props) {
  const router = useRouter();
  const user = useSelector((state) => state.users.value);
  const [grid, setGrid] = useState([]);
  const gridRef = useRef([]); // Nécessaire pour que les listeners socket (créés une seule fois) lisent la grille à jour
  const serverStateRef = useRef(null); // Dernier état envoyé par le back (pièces posées + pièce de chaque joueur)
  const pendingActionsRef = useRef([]); // Actions envoyées que le back n'a pas encore confirmées : { seq, action }
  const nextSeqRef = useRef(1); // Numéro de la prochaine action envoyée
  const softDropTimerRef = useRef(null); // Minuteur de la descente rapide (flèche bas maintenue)
  const [nextPieces, setNextPieces] = useState([]); // Les prochaines pièces du joueur, envoyées par le back
  const [myPlayerIndex, setMyPlayerIndex] = useState(0); // Index du joueur (donne sa couleur)
  const userIdRef = useRef(user._id); // Pour que les listeners socket connaissent le joueur
  userIdRef.current = user._id;
  const [partScores, setPartScores] = useState({});
  const [gameOver, setGameOver] = useState(false);
  const [visibleModal, setVisibleModal] = useState(false);
  const socket = props.socket;
  const socketRef = useRef(socket);
  const [explosions, setExplosions] = useState([]);
  const [explodingLines, setExplodingLines] = useState(new Set());

  // Récupérer l'info que l'utilisateur est sur mobile ou desktop
  const [isMobile, setIsMobile] = useState(false);
  useEffect(() => {
    const userAgent = navigator.userAgent || navigator.vendor || window.opera;
    setIsMobile(/android|iphone|ipad|mobile/i.test(userAgent));
  }, []);

  // Largeur de la grille = celle envoyée par le back (f(qté players))
  const numberOfCols = grid.length > 0 ? grid[0].length : 0;
  const numberOfRows = grid.length;

  // UseEffect pour permettre à socket de se mettre à jour si besoin et que props.socket est modifié
  useEffect(() => {
    socketRef.current = props.socket;
  }, [props.socket]);

  /**
   * Fonction pour mettre à jour la grille affichée, tout en gardant gridRef à jour pour les listeners socket
   *
   * @param {*} newGrid
   */
  const updateGrid = (newGrid) => {
    gridRef.current = newGrid;
    setGrid(newGrid);
  };

  /**
   * Calcule où doit s'afficher la pièce du joueur : la pièce du back, à laquelle on ajoute les actions
   * que le back n'a pas encore confirmées (prédiction). Retourne null si on n'a pas assez d'informations
   */
  const getMyPrediction = () => {
    const serverState = serverStateRef.current;
    if (!serverState || !serverState.fixedGrid) {
      return null;
    }

    const players = serverState.players.map((player) => ({ ...player }));
    const myIndex = players.findIndex(
      (player) => String(player.id) === String(userIdRef.current)
    );
    if (myIndex === -1) {
      return null;
    }

    // Les pièces des autres joueurs sont celles du dernier état reçu
    const otherPieces = players
      .filter((player, index) => index !== myIndex && player.piece)
      .map((player) => player.piece);

    // On rejoue sur la pièce du back les actions que le back n'a pas encore traitées
    let myPiece = players[myIndex].piece;
    let hasLanded = false; // true après une chute immédiate : la pièce est posée, la suivante n'existe pas encore à l'écran
    pendingActionsRef.current.forEach((pending) => {
      if (hasLanded || !myPiece) {
        return;
      }
      myPiece = applyAction(myPiece, pending.action, serverState.fixedGrid, otherPieces);
      if (pending.action === "drop" && isOnFixedGround(myPiece, serverState.fixedGrid)) {
        hasLanded = true;
      }
    });

    return { players, myIndex, myPiece, otherPieces, hasLanded, fixedGrid: serverState.fixedGrid };
  };

  /**
   * Calcule la grille à afficher à partir du dernier état du back :
   * la pièce du joueur reçoit en plus les actions que le back n'a pas encore confirmées (prédiction),
   * et on ajoute la pièce "fantôme" qui montre où elle va atterrir
   */
  const redrawGrid = () => {
    const serverState = serverStateRef.current;
    if (!serverState) {
      return;
    }

    // Le back n'envoie pas le détail des pièces : on affiche simplement sa grille
    if (!serverState.fixedGrid) {
      updateGrid(serverState.grid);
      return;
    }

    const prediction = getMyPrediction();
    if (!prediction) {
      updateGrid(buildDisplayGrid(serverState.fixedGrid, serverState.players, null));
      return;
    }

    const { players, myIndex, myPiece, otherPieces, hasLanded, fixedGrid } = prediction;
    players[myIndex].piece = myPiece;

    // Pièce fantôme : la pièce du joueur tombée le plus bas possible (rien à montrer si elle vient d'être posée)
    let ghost = null;
    if (myPiece && !hasLanded) {
      ghost = { piece: getDropPosition(myPiece, fixedGrid, otherPieces), playerIndex: myIndex };
    }

    updateGrid(buildDisplayGrid(fixedGrid, players, ghost));
  };

  /**
   * Vérifie si l'action est possible pour la pièce du joueur, telle qu'elle est affichée à l'écran
   *
   * @param {*} action
   * @returns
   */
  const canMovePiece = (action) => {
    const prediction = getMyPrediction();
    if (!prediction || !prediction.myPiece || prediction.hasLanded) {
      return false;
    }

    const movedPiece = applyAction(
      prediction.myPiece,
      action,
      prediction.fixedGrid,
      prediction.otherPieces
    );
    // applyAction renvoie la même pièce quand le mouvement est impossible
    return movedPiece !== prediction.myPiece;
  };

  /**
   * Envoi au back de l'action voulue par le joueur : "left", "right", "down", "rotate" ou "drop" (chute immédiate).
   * C'est le back qui vérifie si c'est possible et qui déplace vraiment la pièce.
   * L'action porte un numéro (seq) : le back le renvoie pour dire "j'ai traité ton action n°..."
   *
   * @param {*} action
   * @param {*} onlyIfPossible si true, rien n'est envoyé quand le mouvement est impossible (pour la descente rapide)
   */
  const emitPlayerAction = (action, onlyIfPossible = false) => {
    if (gameOver) {
      return;
    }

    if (onlyIfPossible && !canMovePiece(action)) {
      return;
    }

    const seq = nextSeqRef.current;
    nextSeqRef.current += 1;

    // L'action est gardée en attente jusqu'à ce que le back la confirme (seulement si le back sait gérer la prédiction)
    if (serverStateRef.current?.fixedGrid) {
      pendingActionsRef.current.push({ seq, action });
      if (pendingActionsRef.current.length > MAX_PENDING_ACTIONS) {
        pendingActionsRef.current.shift();
      }
    }

    socketRef.current.emit("player_action", {
      code: props.code, // identifiant unique de la partie
      action,
      seq,
    });

    redrawGrid(); // la pièce bouge tout de suite à l'écran
  };

  /**
   * Descente rapide : tant que le joueur garde la flèche bas appuyée, la pièce descend d'un pas toutes les 60 ms.
   * C'est plus rapide que la descente normale, mais ce n'est pas la chute immédiate (touche espace)
   */
  const startSoftDrop = () => {
    if (softDropTimerRef.current) {
      return;
    }
    emitPlayerAction("down", true);
    softDropTimerRef.current = setInterval(() => emitPlayerAction("down", true), SOFT_DROP_INTERVAL);
  };

  /**
   * Arrêt de la descente rapide (flèche bas relâchée, fenêtre quittée, fin de partie...)
   */
  const stopSoftDrop = () => {
    clearInterval(softDropTimerRef.current);
    softDropTimerRef.current = null;
  };

  /**
   *  // Fonction améliorée pour déclencher une explosion sur une ligne
   *
   * @param {*} lineIndex
   */
  const triggerLineExplosion = (lineIndex) => {
    // Marquer la ligne comme en explosion
    setExplodingLines((prev) => new Set([...prev, lineIndex]));

    // Créer des explosions individuelles pour chaque case de la ligne
    const cols = gridRef.current.length > 0 ? gridRef.current[0].length : 0;
    for (let colIndex = 0; colIndex < cols; colIndex++) {
      const delay = colIndex * 25; // Décalage progressif pour un effet de vague
      setTimeout(() => {
        triggerExplosion(colIndex, lineIndex);
      }, delay);
    }

    // Retirer la ligne de l'état d'explosion après l'animation
    setTimeout(() => {
      setExplodingLines((prev) => {
        const newSet = new Set(prev);
        newSet.delete(lineIndex);
        return newSet;
      });
    }, 400);
  };

  /**
   * Déclenchement de l'explosion pour une case donnée
   *
   * @param {*} col
   * @param {*} row
   */
  const triggerExplosion = (col, row) => {
    const id = Date.now() + Math.random(); // ID unique pour éviter les conflits
    const explosion = {
      id,
      col,
      row,
      timestamp: Date.now(),
    };

    setExplosions((prev) => [...prev, explosion]);

    // Supprimer l'explosion après l'animation
    setTimeout(() => {
      setExplosions((prev) => prev.filter((e) => e.id !== id));
    }, 600);
  };

  // Connexion socket : on écoute tout ce que le back nous envoie
  useEffect(() => {
    const currentSocket = socketRef.current;

    // L'état du jeu envoyé par le back : pièces posées + pièce en mouvement de chaque joueur
    currentSocket.on("game_state", (state) => {
      serverStateRef.current = state;

      // Le back dit jusqu'à quelle action il a répondu : on ne garde que les actions qu'il n'a pas encore traitées
      const me = state.players?.find(
        (player) => String(player.id) === String(userIdRef.current)
      );
      if (me) {
        setNextPieces(me.nextPieces || []);
        setMyPlayerIndex(state.players.indexOf(me));
        pendingActionsRef.current = pendingActionsRef.current.filter(
          (pending) => pending.seq > me.lastSeq
        );
        // Si la page a été rechargée en cours de partie, on repart après le dernier numéro connu du back
        if (nextSeqRef.current <= me.lastSeq) {
          nextSeqRef.current = me.lastSeq + 1;
        }
      }

      redrawGrid();
    });

    // Le tableau des scores transmis depuis le serveur
    currentSocket.on("part_scores", (data) => {
      setPartScores(data);
    });

    // Des lignes viennent d'être complétées : le back les a déjà supprimées, on joue juste l'animation
    currentSocket.on("lines_cleared", ({ rows }) => {
      rows.forEach((lineIndex, i) => {
        setTimeout(() => {
          triggerLineExplosion(lineIndex);
        }, i * 100); // Décaler légèrement chaque ligne
      });
    });

    // Fin de partie décidée par le back
    currentSocket.on("end_game", (code) => {
      if (code === props.code) {
        // si le back a bien envoyé le bon code?
        setGameOver(true);
        setVisibleModal(true);
        pendingActionsRef.current = [];
      }
    });

    // On prévient le back que l'écran de jeu est prêt : la partie démarre quand tous les joueurs le sont
    currentSocket.emit("player_ready", { code: props.code });

    // Si la connexion est coupée puis rétablie en cours de partie (téléphone en veille, réseau instable...), le socket se
    // reconnecte tout seul. On prévient alors le back, pour reprendre la partie et recevoir à nouveau l'état du jeu
    const handleReconnect = () => {
      currentSocket.emit("player_ready", { code: props.code });
    };
    currentSocket.on("connect", handleReconnect);

    // Nettoyage à la destruction
    return () => {
      stopSoftDrop();
      currentSocket.off("connect", handleReconnect);
      currentSocket.off("game_state");
      currentSocket.off("part_scores");
      currentSocket.off("lines_cleared");
      currentSocket.off("end_game");
      currentSocket.disconnect();
    };
  }, []);

  // Gestion des touches par le joueur
  useEffect(() => {
    const handleKeyDown = (e) => {
      if (gameOver) {
        return;
      }
      switch (e.key) {
        case "ArrowLeft":
          e.preventDefault();
          emitPlayerAction("left");
          break;
        case "ArrowRight":
          e.preventDefault();
          emitPlayerAction("right");
          break;
        case "ArrowDown":
          e.preventDefault();
          startSoftDrop(); // descente rapide tant que la touche reste appuyée
          break;
        case "ArrowUp":
          e.preventDefault();
          emitPlayerAction("rotate");
          break;
        case " ":
          e.preventDefault();
          if (!e.repeat) {
            // chute immédiate : une seule fois par appui (pas de répétition si la touche reste appuyée)
            emitPlayerAction("drop");
          }
          break;
        default:
          break;
      }
    };
    const handleKeyUp = (e) => {
      if (e.key === "ArrowDown") {
        stopSoftDrop();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    window.addEventListener("keyup", handleKeyUp);
    window.addEventListener("blur", stopSoftDrop); // si la fenêtre perd le focus, on ne reste pas bloqué en descente rapide
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("keyup", handleKeyUp);
      window.removeEventListener("blur", stopSoftDrop);
      stopSoftDrop();
    };
  }, [gameOver]);

  // Sur téléphone, un écran qui s'éteint coupe la connexion du joueur : on garde l'écran allumé tant que la partie est en cours
  useEffect(() => {
    if (gameOver) {
      return;
    }
    const stopKeepingScreenAwake = keepScreenAwake();
    return () => stopKeepingScreenAwake();
  }, [gameOver]);

  // Fonction pour obtenir la classe CSS d'une cellule
  const getCellClass = (cell, rowIndex, colIndex) => {
    // Une valeur négative = pièce fantôme (la valeur donne le joueur, comme pour les cases remplies)
    let baseClass = `${styles.cell} ${styles.empty}`;
    if (cell < 0) {
      baseClass = `${styles.cell} ${styles[`ghost${-cell}`] || styles.ghost1}`;
    } else if (cell) {
      baseClass = `${styles.cell} ${styles[`filled${cell}`] || styles.filled}`;
    }

    // Ajouter une classe spéciale si la ligne est en explosion
    const explosionClass = explodingLines.has(rowIndex)
      ? ` ${styles.exploding}`
      : "";

    return baseClass + explosionClass;
  };

  // Composant grille intégré avec explosions
  const gridToDisplay = () => {
    return (
      <div
        className={styles.grid}
        style={{
          "--cols": numberOfCols,
          position: "relative",
          display: "inline-block",
          gridTemplateColumns: `repeat(${numberOfCols}, 1fr)`,
        }}
      >
        <div
          className={styles.grid}
          style={{ gridTemplateColumns: `repeat(${numberOfCols}, 1fr)` }}
        >
          {grid.map((row, rowIndex) =>
            row.map((cell, colIndex) => (
              <div
                key={`${rowIndex}-${colIndex}`}
                className={getCellClass(cell, rowIndex, colIndex)}
              ></div>
            ))
          )}
        </div>

        {/* Conteneur des explosions */}
        <div className={styles.explosionsContainer}>
          {explosions.map((explosion) => (
            <div
              key={explosion.id}
              className={styles.explosion}
              style={{
                left: `${(explosion.col * 100) / numberOfCols}%`,
                top: `${(explosion.row * 100) / numberOfRows}%`,
                width: `${100 / numberOfCols}%`,
                height: `${100 / numberOfRows}%`,
              }}
            >
              💥
            </div>
          ))}
        </div>
      </div>
    );
  };

  // Composant endGame
  const endGame = () => {
    const handleReplayClick = () => {
      router.push(`/${props.game.name}`);
    };

    let playersStatsToDisplay = props.lobby.players.map((i, key) => {
      return (
        <div key={key} className={styles.individualPlayerStatContainer}>
          <div className={styles.statsPlayerName}>{i.username}</div>
          <div className={styles.statsContainer}>
            <div className={styles.statsNames}>
              <div className={styles.statLine}>Lignes</div>
              <div className={styles.statLine}>Score</div>
            </div>
            <div className={styles.statsValues}>
              <div className={styles.statLine}>
                {partScores.playersStats &&
                  partScores.playersStats?.find((p) => p.player === i._id)
                    ?.completedLines}
              </div>
              <div className={styles.statLine}>
                {partScores.playersStats &&
                  partScores.playersStats?.find((p) => p.player === i._id)
                    ?.score}
              </div>
            </div>
          </div>
        </div>
      );
    });
    return (
      <div className={styles.endGameWindow}>
        <div className={styles.endGameContainer}>
          <div className={styles.endGameSectionContainerLeft}>
            <h2 className={styles.endGameContainerTitle}>Perf d'équipe</h2>
            <div className={styles.statsContainerLeft}>
              <div className={styles.statsNamesContainer}>
                <div className={styles.statLineTeam}>Nombre de lignes</div>
                <div className={styles.statLineTeam}>Score d'équipe</div>
              </div>
              <div className={styles.statsValues}>
                <div className={styles.statLineTeam}>
                  {partScores.completedLines}
                </div>
                <div className={styles.statLineTeam}>
                  {partScores.teamScore}
                </div>
              </div>
            </div>
          </div>
          <div className={styles.endGameSectionContainerRight}>
            <h2 className={styles.endGameContainerTitle}>
              Stats individuelles
            </h2>
            <div className={styles.statsContainerRight}>
              {playersStatsToDisplay}
            </div>
          </div>
        </div>
        <button
          onClick={() => handleReplayClick()}
          className={styles.btnReplay}
        >
          Rejouer
        </button>
      </div>
    );
  };

  return (
    <div className={styles.container}>
      <Modal
        getContainer="#react-modals"
        closable={false}
        onCancel={() => setVisibleModal(null)}
        open={visibleModal}
        footer={null}
        width={600}
        className="modal"
      >
        {visibleModal && endGame()}
      </Modal>
      {!gameOver && (
        <div className={styles.gameScores}>
          <div className={styles.personalScores}>
            <div className={styles.scoreTitle}>
              <p>
                Score perso :{" "}
                {
                  partScores.playersStats?.find((p) => p.player === user._id)
                    ?.score
                }{" "}
              </p>
              <p>
                Nb lignes perso :{" "}
                {
                  partScores.playersStats?.find((p) => p.player === user._id)
                    ?.completedLines
                }
              </p>
            </div>
          </div>
          <div className={styles.teamScores}>
            <div className={styles.scoreTitle}>
              <p>Score équipe : {partScores.teamScore} </p>
              <p>Nb lignes équipe : {partScores.completedLines} </p>
            </div>
          </div>
          {isMobile && !gameOver && (
          <TouchControls
            onMoveLeft={() => emitPlayerAction("left")}
            onMoveRight={() => emitPlayerAction("right")}
            onRotate={() => emitPlayerAction("rotate")}
            onSoftDropStart={startSoftDrop}
            onSoftDropStop={stopSoftDrop}
            onDrop={() => emitPlayerAction("drop")}
          />
        )}
        </div>
      )}

      <div className={styles.mobileLayout}>
        

        <div className={styles.gameContainer}>{gridToDisplay()}</div>
      </div>

      {/* Les prochaines pièces du joueur, dans sa couleur */}
      {!gameOver && nextPieces.length > 0 && (
        <div className={styles.nextPiecesPanel}>
          <p className={styles.nextPiecesTitle}>Prochaines pièces</p>
          {nextPieces.map((shape, pieceIndex) => (
            <div
              key={pieceIndex}
              className={styles.nextPiece}
              style={{ gridTemplateColumns: `repeat(${shape[0].length}, var(--next-cell))` }}
            >
              {shape.map((shapeRow, rowIndex) =>
                shapeRow.map((block, colIndex) => (
                  <div
                    key={`${rowIndex}-${colIndex}`}
                    className={block ? styles[`filled${myPlayerIndex + 1}`] : styles.empty}
                  ></div>
                ))
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export default Multitris;
