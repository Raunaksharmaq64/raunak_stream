/*
=========================================
  FILE: script.js
  DESCRIPTION:
  Core logical engine for SonicStream.
  Structured into modular controllers for 
  Storage, Theme, Playback, and UI management.
=========================================
*/

/**
 * ================================
 * StorageManager Module
 * Handles persistence for user state
 * ================================
 */
const StorageManager = (() => {
    const KEYS = {
        THEME: 'sonic_theme',
        VOLUME: 'sonic_volume',
        LAST_TRACK: 'sonic_last_track',
        FAVORITES: 'sonic_favorites',
        RECENT: 'sonic_recent_played'
    };

    return {
        save: (key, value) => {
            try {
                localStorage.setItem(key, JSON.stringify(value));
            } catch (e) {
                console.error("Storage Error:", e);
            }
        },
        get: (key, fallback) => {
            const data = localStorage.getItem(key);
            try {
                return data ? JSON.parse(data) : fallback;
            } catch {
                return data || fallback;
            }
        },
        keys: KEYS
    };
})();

/**
 * ================================
 * ThemeController Module
 * Handles appearance and mode switching
 * ================================
 */
const ThemeController = (() => {
    const themeToggle = document.getElementById('themeToggle');
    const themeIcon = document.getElementById('themeIcon');
    const html = document.documentElement;

    const applyTheme = (theme) => {
        html.setAttribute('data-theme', theme);
        document.body.className = `${theme}-theme`;
        themeIcon.setAttribute('data-lucide', theme === 'dark' ? 'sun' : 'moon');
        lucide.createIcons();
        StorageManager.save(StorageManager.keys.THEME, theme);
    };

    const init = () => {
        const savedTheme = StorageManager.get(StorageManager.keys.THEME, 'dark');
        applyTheme(savedTheme);

        themeToggle.addEventListener('click', () => {
            const current = html.getAttribute('data-theme');
            applyTheme(current === 'dark' ? 'light' : 'dark');
        });
    };

    return { init };
})();

/**
 * ================================
 * PlayerController Module
 * Manages the Audio engine & playback state
 * ================================
 */
const PlayerController = (() => {
    const audio = new Audio();
    let state = {
        songs: [], // Will be loaded from songs.json
        currentIndex: 0,
        isPlaying: false,
        isShuffle: false,
        isRepeat: 'none', // none, one, all
        volume: 0.7,
        favorites: [],
        recentlyPlayed: []
    };

    const init = async () => {
        try {
            // Fetch external song data
            const response = await fetch('songs.json');
            state.songs = await response.json();

            // Load persistency
            state.favorites = StorageManager.get(StorageManager.keys.FAVORITES, []);
            state.recentlyPlayed = StorageManager.get(StorageManager.keys.RECENT, []);
            state.volume = StorageManager.get(StorageManager.keys.VOLUME, 0.7);
            state.currentIndex = StorageManager.get(StorageManager.keys.LAST_TRACK, 0);

            // Bounds check
            if (state.currentIndex >= state.songs.length) state.currentIndex = 0;

            audio.volume = state.volume;
            loadTrack(state.currentIndex, false);

            // Refresh playlist UI after data is loaded
            PlaylistManager.refresh();
        } catch (error) {
            console.error("Failed to load songs.json:", error);
            // Fallback empty state
            state.songs = [];
        }
    };

    const loadTrack = (index, autoPlay = true) => {
        if (index < 0 || index >= state.songs.length) return;
        state.currentIndex = index;
        const song = state.songs[index];
        audio.src = song.src;

        UIController.updateTrackInfo(getTrackMetadata(index), isFavorited(index));
        StorageManager.save(StorageManager.keys.LAST_TRACK, index);

        if (autoPlay) play();

        // Add to recently played
        if (!state.recentlyPlayed.includes(index)) {
            state.recentlyPlayed.unshift(index);
            if (state.recentlyPlayed.length > 20) state.recentlyPlayed.pop();
            StorageManager.save(StorageManager.keys.RECENT, state.recentlyPlayed);
        }
    };

    const play = () => {
        audio.play().then(() => {
            state.isPlaying = true;
            UIController.setPlayState(true);
        }).catch(e => console.warn("Autoplay blocked", e));
    };

    const pause = () => {
        audio.pause();
        state.isPlaying = false;
        UIController.setPlayState(false);
    };

    const next = () => {
        let index;
        if (state.isShuffle) {
            index = Math.floor(Math.random() * state.songs.length);
        } else {
            index = state.currentIndex + 1;
            if (index >= state.songs.length) index = 0;
        }
        loadTrack(index);
    };

    const prev = () => {
        let index = state.currentIndex - 1;
        if (index < 0) index = state.songs.length - 1;
        loadTrack(index);
    };

    const toggleFavorite = (index = state.currentIndex) => {
        const pos = state.favorites.indexOf(index);
        if (pos > -1) state.favorites.splice(pos, 1);
        else state.favorites.push(index);

        StorageManager.save(StorageManager.keys.FAVORITES, state.favorites);
        return isFavorited(index);
    };

    const isFavorited = (index) => state.favorites.includes(index);

    const getTrackMetadata = (index) => {
        const song = state.songs[index];
        if (!song) return { name: "Unknown", artist: "Unknown", index };
        return {
            name: song.title,
            artist: song.artist || "SonicStream",
            index,
            path: song.src,
            art: song.art
        };
    };

    // Audio Event Bindings
    audio.addEventListener('timeupdate', () => {
        const percent = (audio.currentTime / audio.duration) * 100 || 0;
        UIController.updateProgress(percent, audio.currentTime, audio.duration);
    });

    audio.addEventListener('ended', () => {
        if (state.isRepeat === 'one') {
            audio.currentTime = 0;
            play();
        } else {
            next();
        }
    });

    return {
        init,
        play,
        pause,
        next,
        prev,
        loadTrack,
        toggleFavorite,
        isFavorited,
        getTrackMetadata,
        setVolume: (v) => {
            audio.volume = v;
            state.volume = v;
            StorageManager.save(StorageManager.keys.VOLUME, v);
        },
        seek: (percent) => {
            if (audio.duration) {
                audio.currentTime = (percent / 100) * audio.duration;
            }
        },
        getState: () => state,
        setShuffle: (val) => state.isShuffle = val,
        setRepeat: (val) => state.isRepeat = val
    };
})();

/**
 * ================================
 * PlaylistManager Module
 * Logic for sorting, searching, and filtering
 * ================================
 */
const PlaylistManager = (() => {
    let currentTab = 'explore';
    let searchQuery = '';

    const filterSongs = () => {
        const state = PlayerController.getState();
        let list = [];

        // Tab Filtering
        if (currentTab === 'explore') list = state.songs.map((_, i) => i);
        else if (currentTab === 'library') list = state.recentlyPlayed;
        else if (currentTab === 'favorites') list = state.favorites;

        // Search Filtering
        if (searchQuery) {
            list = list.filter(index => {
                const meta = PlayerController.getTrackMetadata(index);
                return meta.name.toLowerCase().includes(searchQuery.toLowerCase());
            });
        }

        return list;
    };

    const render = () => {
        const filteredIndices = filterSongs();
        UIController.renderGrid(filteredIndices);
    };

    return {
        setTab: (tab) => {
            currentTab = tab;
            render();
        },
        setSearch: (query) => {
            searchQuery = query;
            render();
        },
        refresh: render
    };
})();

/**
 * ================================
 * UIController Module
 * Handles all DOM updates & browser APIs (Canvas)
 * ================================
 */
const UIController = (() => {
    const grid = document.getElementById('playlistGrid');
    const noResults = document.getElementById('noResults');
    const itemCount = document.getElementById('itemCount');
    const viewTitle = document.getElementById('viewTitle');
    const searchInput = document.getElementById('searchInput');
    const clearSearch = document.getElementById('clearSearch');

    // Player DOM
    const currentTitle = document.getElementById('currentTitle');
    const currentArtist = document.getElementById('currentArtist');
    const playerThumb = document.getElementById('playerThumb');
    const likeIcon = document.getElementById('likeIcon');
    const playPauseIcon = document.getElementById('playPauseIcon');
    const progressPlayed = document.getElementById('progressPlayed');
    const currentTimeEl = document.getElementById('currentTime');
    const durationEl = document.getElementById('duration');
    const volumeLevel = document.getElementById('volumeLevel');
    const visualizer = document.getElementById('visualizerMock');

    const thumbCache = new Map();

    /**
     * THUMBNAIL GENERATOR
     * Uses Canvas to create high-end neon gradients with track titles.
     * Explain: We draw a dynamic linear gradient, add a glow effect,
     * and overlay the song name with modern typography.
     */
    const getThumbnail = (name) => {
        if (thumbCache.has(name)) return thumbCache.get(name);

        const canvas = document.getElementById('thumbGenCanvas');
        const ctx = canvas.getContext('2d');

        // Gradient background
        const grad = ctx.createLinearGradient(0, 0, 500, 500);
        const palettes = [
            ['#8b5cf6', '#ec4899'],
            ['#0ea5e9', '#8b5cf6'],
            ['#f43f5e', '#fb923c']
        ];
        const p = palettes[Math.floor(Math.random() * palettes.length)];
        grad.addColorStop(0, p[0]);
        grad.addColorStop(1, p[1]);

        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, 500, 500);

        // Styling
        ctx.fillStyle = 'white';
        ctx.textAlign = 'center';
        ctx.font = '700 48px Poppins';
        ctx.shadowBlur = 20;
        ctx.shadowColor = 'rgba(0,0,0,0.3)';

        // Icon
        ctx.font = '80px Arial';
        ctx.fillText('🎧', 250, 200);

        // Wrap Text
        ctx.font = '700 42px Poppins';
        const words = name.split(' ');
        let line = '';
        let y = 320;
        for (let n = 0; n < words.length; n++) {
            let test = line + words[n] + ' ';
            if (ctx.measureText(test).width > 400 && n > 0) {
                ctx.fillText(line, 250, y);
                line = words[n] + ' ';
                y += 55;
            } else { line = test; }
        }
        ctx.fillText(line, 250, y);

        const dataUrl = canvas.toDataURL();
        thumbCache.set(name, dataUrl);
        return dataUrl;
    };

    return {
        renderGrid: (indices) => {
            grid.innerHTML = '';
            itemCount.textContent = `${indices.length} tracks`;
            noResults.hidden = indices.length > 0;

            indices.forEach(idx => {
                const meta = PlayerController.getTrackMetadata(idx);
                const thumb = getThumbnail(meta.name);

                const card = document.createElement('div');
                card.className = `song-card ${PlayerController.getState().currentIndex === idx ? 'active' : ''}`;
                card.innerHTML = `
                    <div class="card-top">
                        <img src="${thumb}" alt="${meta.name}" loading="lazy">
                        <div class="card-overlay">
                            <button class="btn-play-card"><i data-lucide="play"></i></button>
                        </div>
                    </div>
                    <div class="card-info">
                        <h3>${meta.name}</h3>
                        <p>SonicStream Original</p>
                    </div>
                `;

                card.addEventListener('click', () => {
                    PlayerController.loadTrack(idx);
                });

                grid.appendChild(card);
            });
            lucide.createIcons();
        },

        updateTrackInfo: (meta, isFav) => {
            currentTitle.textContent = meta.name;
            currentArtist.textContent = meta.artist;
            playerThumb.innerHTML = `<img src="${getThumbnail(meta.name)}" alt="playing">`;
            likeIcon.setAttribute('data-lucide', isFav ? 'heart' : 'heart');
            document.getElementById('btnLike').classList.toggle('active', isFav);
            lucide.createIcons();
        },

        setPlayState: (playing) => {
            playPauseIcon.setAttribute('data-lucide', playing ? 'pause' : 'play');
            visualizer.classList.toggle('playing-anim', playing);
            lucide.createIcons();
        },

        updateProgress: (percent, current, total) => {
            progressPlayed.style.width = `${percent}%`;
            document.querySelector('.progress-handle').style.left = `${percent}%`;

            currentTimeEl.textContent = UIController.formatTime(current);
            if (total) durationEl.textContent = UIController.formatTime(total);
        },

        formatTime: (sec) => {
            if (isNaN(sec)) return "0:00";
            const m = Math.floor(sec / 60);
            const s = Math.floor(sec % 60);
            return `${m}:${s < 10 ? '0' : ''}${s}`;
        }
    };
})();

/**
 * ================================
 * SettingsController Module
 * Handles settings modal and system actions
 * ================================
 */
const SettingsController = (() => {
    const modal = document.getElementById('settingsModal');
    const resetBtn = document.getElementById('btnResetData');

    const open = () => {
        modal.classList.add('active');
    };

    const close = () => {
        modal.classList.remove('active');
    };

    const resetData = () => {
        if (confirm("Are you sure you want to reset all app data? This will clear favorites and history.")) {
            localStorage.clear();
            window.location.reload();
        }
    };

    const init = () => {
        document.getElementById('closeSettings').addEventListener('click', close);
        resetBtn.addEventListener('click', resetData);

        // Close on backdrop click
        modal.addEventListener('click', (e) => {
            if (e.target === modal) close();
        });
    };

    return { init, open, close };
})();

/**
 * ================================
 * Initialization & Event Listeners
 * ================================
 */
document.addEventListener('DOMContentLoaded', () => {
    // 1. Initialize Modules
    ThemeController.init();
    PlayerController.init();
    PlaylistManager.refresh();

    // 2. Tab Navigation
    document.querySelectorAll('.nav-tab').forEach(btn => {
        btn.addEventListener('click', () => {
            document.querySelector('.nav-tab.active').classList.remove('active');
            btn.classList.add('active');

            const tab = btn.dataset.tab;
            document.getElementById('viewTitle').textContent = btn.querySelector('span').textContent;
            PlaylistManager.setTab(tab);

            // Close mobile sidebar if open
            const sidebar = document.querySelector('.sidebar');
            const overlay = document.getElementById('drawerOverlay');
            if (sidebar.classList.contains('active')) {
                sidebar.classList.remove('active');
                overlay.classList.remove('active');
            }
        });
    });

    PlaylistManager.setSearch('');

    // 4. Mobile Menu & Settings Modal
    const menuToggle = document.getElementById('menuToggle');
    const sidebar = document.querySelector('.sidebar');
    const overlay = document.getElementById('drawerOverlay');

    menuToggle.addEventListener('click', () => {
        sidebar.classList.add('active');
        overlay.classList.add('active');
    });

    overlay.addEventListener('click', () => {
        sidebar.classList.remove('active');
        overlay.classList.remove('active');
    });

    SettingsController.init();
    document.querySelector('button[title="Settings"]').addEventListener('click', () => {
        SettingsController.open();
    });

    // 5. Playback Controls
    document.getElementById('btnPlayPause').addEventListener('click', () => {
        const state = PlayerController.getState();
        if (state.isPlaying) PlayerController.pause();
        else PlayerController.play();
    });

    document.getElementById('btnNext').addEventListener('click', () => PlayerController.next());
    document.getElementById('btnPrev').addEventListener('click', () => PlayerController.prev());

    document.getElementById('btnLike').addEventListener('click', () => {
        const active = PlayerController.toggleFavorite();
        UIController.updateTrackInfo(PlayerController.getTrackMetadata(PlayerController.getState().currentIndex), active);
        PlaylistManager.refresh(); // Update the favorites tab if active
    });

    // 6. Volume & Progress Seek
    document.getElementById('progressArea').addEventListener('click', (e) => {
        const rect = e.currentTarget.getBoundingClientRect();
        const percent = ((e.clientX - rect.left) / rect.width) * 100;
        PlayerController.seek(percent);
    });

    document.getElementById('volumeSlider').addEventListener('click', (e) => {
        const rect = e.currentTarget.getBoundingClientRect();
        const vol = (e.clientX - rect.left) / rect.width;
        const clampedVol = Math.max(0, Math.min(1, vol));
        PlayerController.setVolume(clampedVol);
        document.getElementById('volumeLevel').style.width = `${clampedVol * 100}%`;
    });

    // 7. Toggle Shuffle / Repeat
    document.getElementById('btnShuffle').addEventListener('click', (e) => {
        const btn = e.currentTarget;
        const isCurrentlyOn = btn.classList.toggle('active');
        PlayerController.setShuffle(isCurrentlyOn);
    });

    document.getElementById('btnRepeat').addEventListener('click', (e) => {
        const btn = e.currentTarget;
        const state = PlayerController.getState();
        if (state.isRepeat === 'none') {
            PlayerController.setRepeat('all');
            btn.classList.add('active');
            btn.innerHTML = `<i data-lucide="repeat"></i>`;
        } else if (state.isRepeat === 'all') {
            PlayerController.setRepeat('one');
            btn.innerHTML = `<i data-lucide="repeat-1"></i>`;
        } else {
            PlayerController.setRepeat('none');
            btn.classList.remove('active');
            btn.innerHTML = `<i data-lucide="repeat"></i>`;
        }
        lucide.createIcons();
    });
});

// ==========================================
// FUTURE FEATURES (Currently Disabled)
// ==========================================

/*
// 1. Audio visualizer using Web Audio API
const initVisualizer = (audioElement) => {
    const context = new AudioContext();
    const src = context.createMediaElementSource(audioElement);
    const analyzer = context.createAnalyser();
    src.connect(analyzer);
    analyzer.connect(context.destination);
    // ... animation loop to draw to canvas
};

// 2. Online streaming support
// fetch('https://api.example.com/songs').then(res => res.json()).then(data => ...)

// 3. User login system
// function loginUser(email, pass) { ... }

// 4. Playlist creation feature
// function createPlaylist(name) { ... }

// 5. Drag and drop song reordering
// grid.addEventListener('dragstart', (e) => { ... });

// 6. Song recommendations system
// function suggestSongs(genre) { ... }
*/
