/**
 * main.js — Scratch-Off Game Frontend
 * ─────────────────────────────────────────────────────────────────────────────
 * Responsibilities:
 *   1. Extract gameID from URL parameters
 *   2. Fetch game data from code.gs
 *   3. Register player and wait for all players to connect
 *   4. Load groom image as background
 *   5. Enable scratching and determine winner
 * ─────────────────────────────────────────────────────────────────────────────
 */

// ─── CONFIG ──────────────────────────────────────────────────────────────────

const GAS_ENDPOINT = "https://script.google.com/macros/s/AKfycbzRzk43xS-NNcp23-tVzTka0RWG4CZznsTbmKRuvcNj_3rd40rW-5AHq6RikTa38DfJMw/exec";

// Original background image dimensions
const PORTRAIT_IMAGE_HEIGHT = 1080;
const PORTRAIT_IMAGE_WIDTH = 1920;
const LANDSCAPE_IMAGE_HEIGHT = 1080;
const LANDSCAPE_IMAGE_WIDTH = 1920;
// Your point on the original image
const PORTRAIT_SCRATCHER_X = 845;
const PORTRAIT_SCRATCHER_Y = 470;
const LANDSCAPE_SCRATCHER_X = 320;
const LANDSCAPE_SCRATCHER_Y = 270;

// Number of decoy images available
const decoyImage = 2;

// ─── STATE ───────────────────────────────────────────────────────────────────

let gameID;
let gameData = null;
let playerNum = null;
let allPlayersConnected = false;
let isWinner = false;
let clientId = null; // persistent identifier for this browser/session

let targetX;
let targetY;
let originalWidth;
let originalHeight;
let scratcher, canvasOriginalHeight, canvasOriginalWidth;
let scratchers = [];
let pct = 0;

// Color and text configuration
const color1 = '#ff95c8';
const color2 = '#5194f8';
const color3 = '#969696';
const colortxt1 = '#ff0b9a';
const colortxt2 = '#7FB1ED';
const colortxt3 = '#000000';

let color = color2;
let colortxt = colortxt2;
let gendertext = "It is a Win!";
let soundHandle = new Audio();
let triggered = false;
let nosound = true;

// ─── INITIALIZATION ──────────────────────────────────────────────────────────

document.addEventListener("DOMContentLoaded", async function() {
  // persistent client id for reconnect logic
  clientId = localStorage.getItem('scratchClientId');
  if (!clientId) {
    clientId = 'pid_' + Math.random().toString(36).substr(2,9);
    localStorage.setItem('scratchClientId', clientId);
  }
  
  // Extract gameID from URL
  const params = new URLSearchParams(window.location.search);
  gameID = params.get("gameID");

  if (!gameID) {
    showError("No game ID provided in URL");
    scratcher = document.getElementById('scratcher');
  canvasOriginalHeight = scratcher.height;
  canvasOriginalWidth = scratcher.width;
  scratcher.style.zIndex = '0';

    let scratchers = new Array(1);
    scratchers[0] = new Scratcher('scratcher');
    scratchers[0].setImages('images/s1bg.jpg', 'images/foreground.jpg');
    return;
  }

  showLoading("Fetching game data...");
  
  try {
    // Fetch game data
    const payload = new FormData();
    payload.append("action", "getGameData");
    payload.append("gameId", gameID);

    const response = await fetch(GAS_ENDPOINT, {
      method: "POST",
      body: payload
    });

    const json = await response.json();

    if (!json.success) {
      showError("Game not found: " + (json.error || "Unknown error"));
      return;
    }

    gameData = json.data;
    
    // Register this player
    showLoading("Registering player...");
    await registerPlayer();

    // Wait for all players to connect
    showLoading("Waiting for other players (" + gameData.connectedPlayers + "/" + gameData.maxPlayers + ")...", (gameData.connectedPlayers / gameData.maxPlayers) * 100);
    await waitForAllPlayers();

    // All players connected - initialize game
    showLoading("Initializing game...");
    initPage();

  } catch (err) {
    // registration or initialization failed
    showError("Error: " + err.message);
    CrispyToast.error(err.message);
  }
});

// ─── FUNCTIONS ───────────────────────────────────────────────────────────────

/**
 * Register this player and get their player number
 */
async function registerPlayer() {
  const payload = new FormData();
  payload.append("action", "registerPlayer");
  payload.append("gameId", gameID);
  if (clientId) payload.append("clientId", clientId);

  const response = await fetch(GAS_ENDPOINT, {
    method: "POST",
    body: payload
  });

  const json = await response.json();

  if (!json.success) {
    throw new Error("Failed to register: " + (json.error || "Unknown error"));
  }

  playerNum = json.playerNum;
  isWinner = (playerNum === gameData.winnerIndex);
}

/**
 * Poll for all players to connect (max 5 minutes)
 */
async function waitForAllPlayers() {
  const maxWaitTime = 5 * 60 * 1000; // 5 minutes
  const startTime = Date.now();
  const pollInterval = 2000; // 2 seconds

  while (Date.now() - startTime < maxWaitTime) {
    // Refresh game data
    const payload = new FormData();
    payload.append("action", "getGameData");
    payload.append("gameId", gameID);
    if (playerNum) payload.append("playerNum", playerNum);

    const response = await fetch(GAS_ENDPOINT, {
      method: "POST",
      body: payload
    });

    const json = await response.json();

    if (json.success) {
      gameData = json.data;
      showLoading("Waiting for other players (" + gameData.connectedPlayers + "/" + gameData.maxPlayers + ")...", (gameData.connectedPlayers / gameData.maxPlayers) * 100);

      if (gameData.connectedPlayers >= gameData.maxPlayers) {
        allPlayersConnected = true;
        return;
      }
    }

    // Wait before next poll
    await new Promise(resolve => setTimeout(resolve, pollInterval));
  }

  throw new Error("Timeout waiting for all players to connect");
}

/**
 * Show loading message
 */
function showLoading(message, progress = null) {
  const loadingDiv = document.getElementById("loading-text");
  const messageDiv = document.getElementById("loading-message");
  const progressBar = document.getElementById("progress-bar");
  const progressFill = document.getElementById("progress-fill");
  if (loadingDiv && messageDiv) {
    messageDiv.textContent = message;
    loadingDiv.style.display = 'block';
    if (progress !== null) {
      progressBar.style.display = 'block';
      progressFill.style.width = progress + '%';
    } else {
      progressBar.style.display = 'none';
    }
  }
}

/**
 * Preload an image and return a promise
 */
function preloadImage(url) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = (e) => {
      console.warn('Image failed to load:', url, e);
      reject(new Error('Failed to load image: ' + url));
    };
    img.src = url;
  });
}

/**
 * Show error message
 */
function showError(message) {
  const errorDiv = document.getElementById("error-text");
  if (!errorDiv) {
    const div = document.createElement("div");
    div.id = "error-text";
    div.style.cssText = "position:fixed;top:20px;left:20px;right:20px;padding:20px;background:rgba(224,90,43,0.9);color:white;border-radius:4px;font-size:16px;z-index:1000";
    document.body.insertBefore(div, document.body.firstChild);
  }
  const errorDiv2 = document.getElementById("error-text");
  errorDiv2.textContent = message;
}

/**
 * Initialize the game page
 */
function initPage() {
  if (!document.createElement('canvas').getContext) {
    showError('This browser does not support canvas');
    return;
  }

  document.getElementById("id01").style.display = 'block';
  
  // Groom name display
  const babyEl = document.getElementById("baby");
  if (babyEl) babyEl.textContent = 'Baby ' + gameData.groomName;
  const surnameEl = document.getElementById("surname");
  if (surnameEl) surnameEl.textContent = gameData.groomName;

  // Sound setup
  document.querySelector(".nosoundbtn").addEventListener("click", function() {
    document.getElementById("id01").style.display = 'none';
    nosound = true;
    setupScratcher();
  });

  document.querySelector(".withsoundbtn").addEventListener("click", function() {
    document.getElementById("id01").style.display = 'none';
    nosound = false;
    soundHandle = document.getElementById("soundHandle");
    soundHandle.autoplay = false;
    soundHandle.muted = false;
    soundHandle.src = 'audio/celebrate.mp3';
    // Audio will be played after scratchesended event
    setupScratcher();
  });

  document.addEventListener("visibilitychange", function() {
    if (document.visibilityState !== "visible") {
      soundHandle.pause();
      soundHandle.currentTime = 0;
    }
  });

  document.getElementById("resetbutton").style.backgroundColor = colortxt;
}

/**
 * Setup the scratcher canvas
 */
function setupScratcher() {
  scratcher = document.getElementById('scratcher');
  canvasOriginalHeight = scratcher.height;
  canvasOriginalWidth = scratcher.width;
  scratcher.style.zIndex = '0';

  scratchers = new Array(1);
  scratchers[0] = new Scratcher('scratcher');

  // Preload images before passing to scratcher to avoid broken image state
  let rnd = Math.floor(Math.random() * decoyImage) + 1;
  let backgroundImage = isWinner ? (gameData.groomBase64 ? 'data:' + gameData.groomMimeType + ';base64,' + gameData.groomBase64 : gameData.groomUrl) : 'images/s' + rnd + 'bg.jpg';

  function startScratchWith(bg) {
    // Set up loader
    let scratcherLoadedCount = 0;
    function onScratcherLoaded() {
      scratcherLoadedCount++;
      if (scratcherLoadedCount === scratchers.length) {
        positionCanvas();
        // Show instructions
        if (document.getElementById('loading-text')) {
          document.getElementById('loading-text').style.display = 'none';
        }
        if (document.getElementById('inst-text')) {
          document.getElementById('inst-text').style.display = 'block';
        }
      }
    }

    scratchers[0].addEventListener('imagesloaded', onScratcherLoaded);
    scratchers[0].setImages(bg, 'images/foreground.jpg');
  }

  Promise.all([
    preloadImage(backgroundImage),
    preloadImage('images/foreground.jpg')
  ]).then(() => {
    startScratchWith(backgroundImage);
  }).catch(err => {
    console.warn('preload failed for', backgroundImage, err);
    if (backgroundImage !== 'images/s2bg.jpg') {
      // if groom image failed, log it and still start with default but mark it
      console.warn('Groom image inaccessible, using default background instead');
      CrispyToast.warning('Unable to load groom photo; using default image');
      backgroundImage = 'images/s2bg.jpg';
      Promise.all([
        preloadImage(backgroundImage),
        preloadImage('images/foreground.jpg')
      ]).then(() => {
        startScratchWith(backgroundImage);
      }).catch(err2 => {
        showError('Failed to load default images: ' + err2.message);
      });
    } else {
      showError('Failed to load images: ' + err.message);
    }
  });

  // Handle scratch event
  scratchers[0].addEventListener('scratchesended', function() {
    const p = 25;
    pct = (this.fullAmount(40) * 100) | 0;

    if (!triggered && pct > p) {
      triggered = true;

      // Play sound only for winners
      if (isWinner && !nosound && soundHandle) {
        soundHandle.currentTime = 0;
        soundHandle.play().catch(err => {
          console.log('Could not play audio:', err);
        });
      }

      // Show win message
      const instEl = document.getElementById("inst-text");
      if (instEl) {
        instEl.style.display = 'block';
        instEl.innerHTML = isWinner ? "<span style='font-size:24px; font-weight:bold; color:#ff95c8; text-shadow: 2px 2px 4px #000;'>🎉 YOU WIN! 🎉</span>" : "<span style='font-size:24px; font-weight:bold; color:#5194f8; text-shadow: 2px 2px 4px #000;'>You didn't win this time!</span>";
      }
      // hide any preview images if present
    document.querySelectorAll(".images").forEach(el => el.style.display = 'none');

/* 
      document.getElementById("boy").style.display = 'none';
      document.getElementById("or").style.display = 'none';
      document.getElementById("girl").style.display = 'none';
      document.getElementById("H3").style.display = 'none';
      document.getElementById("H4").style.display = 'none'; */

      scratchers[0].clear();

      if (isWinner) {
        confetti_effect();
      }

      setTimeout(function() {
        document.getElementById("resetbutton").style.display = 'block';
      }, 2000);
    }
  });

  // Reset button
  document.getElementById("resetbutton").addEventListener('click', function() {
    onResetClicked(scratchers);
  });

function onResetClicked(scratchers) {
    pct = 0;
    triggered = false;
    soundHandle.pause();
    soundHandle.currentTime = 0;
    const resetBtn = document.getElementById("resetbutton");
    if (resetBtn) resetBtn.style.display = 'none';
    // Hide win message and show instruction
    const instEl = document.getElementById("inst-text");
    if (instEl) {
      instEl.innerHTML = "Scratch to Find the Groom!";
      instEl.style.display = 'block';
    }
    // restore any preview images
    document.querySelectorAll(".images").forEach(el => el.style.display = 'block');
    for (let i = 0; i < scratchers.length; i++) {
      scratchers[i].reset();
    }
}

  // Handle orientation changes
  window.addEventListener('orientationchange', function() {
    positionCanvas();
  });

  window.addEventListener('resize', function() {
    positionCanvas();
  });
}

/**
 * Position and size the canvas
 */
    function positionCanvas() {
    
   
            // Use media query to match CSS orientation logic
            const isLandscape = window.matchMedia('(orientation: landscape) and (max-width: 1023px)').matches;
            let factor=1;
            const screenHeight = window.visualViewport.height || window.innerHeight;
            const screenWidth = window.visualViewport.width|| window.innerWidth;
            //console.log("screen " + screenHeight + " " + screenWidth);
            let scaledImageHeight, scaledImageWidth, imageLeftOffset, imageTopOffset,canvasX, canvasY;
            let scale;
            if (isLandscape) {
                originalWidth = LANDSCAPE_IMAGE_WIDTH;
                originalHeight = LANDSCAPE_IMAGE_HEIGHT;
                targetX = LANDSCAPE_SCRATCHER_X;
                targetY = LANDSCAPE_SCRATCHER_Y;
                factor=1.5;
                scale = screenWidth / originalWidth;
                scaledImageWidth = screenWidth;
                scaledImageHeight = originalHeight * scale;
                imageLeftOffset = 0;
                imageTopOffset = (screenHeight - scaledImageHeight) / 2;
                canvasX = imageLeftOffset + targetX * scale;
                canvasY = imageTopOffset + targetY * scale;
            } else {
                originalWidth = PORTRAIT_IMAGE_WIDTH;
                originalHeight = PORTRAIT_IMAGE_HEIGHT;
                targetX = PORTRAIT_SCRATCHER_X;
                targetY = PORTRAIT_SCRATCHER_Y;
                factor=1.17;
                scale = screenHeight / originalHeight;
                scaledImageWidth = originalWidth * scale;
                scaledImageHeight = screenHeight;
                imageLeftOffset = (screenWidth - scaledImageWidth) / 2;
                imageTopOffset = 0;
                canvasX = imageLeftOffset + targetX * scale;
                canvasY = imageTopOffset + targetY * scale;
            }
                scratcher.style.left = `${canvasX}px`;
                scratcher.style.top = `${canvasY}px`;
                //alert();
                //alert("screen " + screenHeight);
                // Optionally scale canvas size too
                    // Always use the original canvas size for scaling
                scratcher.width = canvasOriginalWidth * scale * factor;
                scratcher.height = canvasOriginalHeight * scale * factor;

                // For iOS safe area
                scratcher.style.height = `calc(${scratcher.height}px - constant(safe-area-inset-bottom))`;
                scratcher.style.height = `calc(${scratcher.height}px - env(safe-area-inset-bottom))`; 
                
                if(scratchers[0]){ 
                    if (triggered) {
                    scratchers[0].resetnoclear(true);
                } else {
                    scratchers[0].resetnoclear(false);
                }   
                }

      }

/**
 * Confetti effect for winners
 */
function confetti_effect() {
  if (triggered !== true) return;
  if (!nosound) {
    soundHandle.volume = 0.5;
    soundHandle.play();
  }

  const duration = 10 * 1000;
  const end = Date.now() + duration;
  const defaults = { startVelocity: 10, spread: 360, ticks: 70, zIndex: 0 };
  const particleCount = 5;

  (function frame() {
    confetti({
      ...defaults,
      particleCount,
      origin: { x: Math.random() * 0.2 + 0.1, y: Math.random() - 0.2 },
      colors: [colortxt]
    });
    confetti({
      ...defaults,
      particleCount,
      origin: { x: Math.random() * 0.2 + 0.7, y: Math.random() - 0.2 },
      colors: [colortxt]
    });

    if (Date.now() < end) {
      requestAnimationFrame(frame);
    }
  })();
}
