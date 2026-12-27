// Ce fichier sert UNIQUEMENT à l'affichage : il permet de déplacer tout de suite à l'écran la pièce du joueur,
// sans attendre la réponse du back (qui peut prendre 100 à 300 ms selon la distance).
// Le back reste la seule référence : à chaque "game_state" reçu, le front se recale sur la pièce envoyée par le back.
// Les règles ci-dessous sont donc volontairement les mêmes que dans le back (services/multitris.js).

/**
 * Fonction pour faire pivoter une matrice 2D dans le sens horaire
 *
 * @param {*} shape
 * @returns
 */
export const rotateShape = (shape) => {
  return shape[0].map((_, colIndex) =>
    shape.map((row) => row[colIndex]).reverse()
  );
};

/**
 * Vérifie si la case de la grille (y, x) est occupée par une pièce { shape, row, col }
 *
 * @param {*} piece
 * @param {*} y
 * @param {*} x
 * @returns
 */
const isCellInPiece = (piece, y, x) => {
  const shapeRow = piece.shape[y - piece.row];
  return shapeRow !== undefined && shapeRow[x - piece.col] === 1;
};

/**
 * Vérifie si une pièce peut se trouver à la position row/col (case en haut à gauche) :
 * elle ne doit sortir de la grille, ni toucher les pièces posées, ni toucher la pièce d'un autre joueur
 *
 * @param {*} fixedGrid
 * @param {*} otherPieces
 * @param {*} shape
 * @param {*} row
 * @param {*} col
 * @returns
 */
const isPositionFree = (fixedGrid, otherPieces, shape, row, col) => {
  const numberOfRows = fixedGrid.length;
  const numberOfCols = fixedGrid[0].length;

  for (let i = 0; i < shape.length; i++) {
    for (let j = 0; j < shape[i].length; j++) {
      if (shape[i][j] === 0) {
        continue;
      }
      const gridY = row + i;
      const gridX = col + j;

      if (gridY > numberOfRows - 1 || gridX < 0 || gridX > numberOfCols - 1) {
        return false;
      }
      if (fixedGrid[gridY][gridX] !== 0) {
        return false;
      }
      if (otherPieces.some((otherPiece) => isCellInPiece(otherPiece, gridY, gridX))) {
        return false;
      }
    }
  }
  return true;
};

/**
 * Applique l'action voulue ("left", "right", "down" ou "rotate") à la pièce du joueur.
 * Retourne la nouvelle pièce si le mouvement est possible, sinon la même pièce (comme le fait le back)
 *
 * @param {*} piece
 * @param {*} action
 * @param {*} fixedGrid
 * @param {*} otherPieces
 * @returns
 */
export const applyAction = (piece, action, fixedGrid, otherPieces) => {
  if (!piece) {
    return piece;
  }

  let newShape = piece.shape;
  let newRow = piece.row;
  let newCol = piece.col;

  switch (action) {
    case "left":
      newCol -= 1;
      break;
    case "right":
      newCol += 1;
      break;
    case "down":
      newRow += 1;
      break;
    case "rotate":
      newShape = rotateShape(piece.shape);
      break;
    default:
      return piece;
  }

  if (!isPositionFree(fixedGrid, otherPieces, newShape, newRow, newCol)) {
    return piece;
  }
  return { shape: newShape, row: newRow, col: newCol };
};

/**
 * Grille à afficher : la grille des pièces posées + la pièce en mouvement de chaque joueur.
 * Le joueur d'index i colorie ses cases avec la valeur i + 1 (comme dans le back)
 *
 * @param {*} fixedGrid
 * @param {*} players tableau de joueurs { piece } (piece vaut null si le joueur n'a pas de pièce)
 * @returns
 */
export const buildDisplayGrid = (fixedGrid, players) => {
  const grid = fixedGrid.map((row) => [...row]);

  players.forEach((player, playerIndex) => {
    if (!player.piece) {
      return;
    }
    const { shape, row, col } = player.piece;
    shape.forEach((shapeRow, i) => {
      shapeRow.forEach((block, j) => {
        if (block === 1) {
          grid[row + i][col + j] = playerIndex + 1;
        }
      });
    });
  });

  return grid;
};
