window.createAudioPlayback = (() => {
    let owner;

    return (audio, { signal, update, cancelFade, fadeOut }) => {
        let attempt = 0;
        let requested = false;
        let pending = false;
        let loading = false;
        const options = { signal };

        const refresh = (busy) => {
            loading = busy;
            update(requested, busy);
        };

        const stop = (fade = false) => {
            const shouldFade = fade && requested && !loading && !audio.paused;
            const stopped = ++attempt;
            requested = pending = false;
            cancelFade();
            refresh(false);
            const pause = () => {
                if (stopped !== attempt) return;
                audio.pause();
                if (owner === stop) owner = null;
            };
            if (shouldFade) fadeOut(pause);
            else pause();
        };

        const start = (prepare, fadeIn) => {
            if (signal?.aborted) return;
            if (owner && owner !== stop) owner();
            owner = stop;
            const playing = ++attempt;
            requested = pending = true;
            prepare();
            refresh(true);
            fadeIn();
            audio.play().then(() => {
                if (playing !== attempt) return;
                pending = false;
                if (audio.paused || audio.error) stop();
                else refresh(audio.readyState < 3);
            }, error => {
                if (playing !== attempt) return;
                stop();
                console.warn('Audio playback failed:', error);
            });
        };

        audio.addEventListener('waiting', () => {
            if (requested && !audio.paused && audio.readyState < 3) refresh(true);
        }, options);
        audio.addEventListener('playing', () => {
            if (requested && !pending && !audio.paused && audio.readyState >= 3) refresh(false);
        }, options);
        audio.addEventListener('pause', () => {
            if (requested && !pending && audio.paused && !audio.ended) stop();
        }, options);
        audio.addEventListener('error', () => {
            if (requested && audio.error) stop();
        }, options);

        return { start, stop, requested: () => requested };
    };
})();

window.pageReady(() => {
    if (document.documentElement.hasAttribute('data-legacy-reading')) return;
    const playerUI = document.getElementById('header-player');
    if (!playerUI) return;

    const desktopSlot = document.querySelector('[data-player-slot="desktop"]');
    const mobileSlot = document.querySelector('[data-player-slot="mobile"]');
    const desktopQuery = window.matchMedia('(min-width: 48rem)');
    const trackQuery = window.matchMedia('(min-width: 48rem)');

    const placePlayer = () => {
        const slot = desktopQuery.matches ? desktopSlot : mobileSlot;
        if (slot && playerUI.parentElement !== slot) slot.appendChild(playerUI);
    };

    placePlayer();

    if (desktopQuery.addEventListener) {
        desktopQuery.addEventListener('change', placePlayer);
    } else {
        desktopQuery.addListener(placePlayer);
    }

    const audio = new Audio();
    audio.preload = 'metadata';
    audio.volume = 0.5;

    let currentPlayIndex = -1;
    let currentReleaseUrl = '';
    let tracks = [];
    let fadeRAF = null;
    let hideTimer = null;
    let isDraggingProg = false;

    const pTitle = document.getElementById('player-title');
    const pTitleText = pTitle.querySelector('[data-audio-title]');
    const pTime = document.getElementById('player-time');
    const pProgContainer = document.getElementById('player-progress-container');
    const pProgBar = document.getElementById('player-progress-bar');
    const iconPPlay = document.getElementById('player-icon-play');
    const iconPPause = document.getElementById('player-icon-pause');
    const playPauseBtn = document.getElementById('player-play-pause');

    const formatTime = (sec) => {
        if (isNaN(sec)) return '0:00';
        const m = Math.floor(sec / 60);
        const s = Math.floor(sec % 60).toString().padStart(2, '0');
        return `${m}:${s}`;
    };

    const syncPlayerUI = (isPlaying) => {
        iconPPlay.hidden = isPlaying;
        iconPPause.hidden = !isPlaying;
        playPauseBtn.setAttribute('aria-label', isPlaying ? 'Pause' : 'Play');
    };

    const clamp = (v) => Math.max(0, Math.min(1, v));

    const fadeIn = (targetVol) => {
        cancelAnimationFrame(fadeRAF);
        audio.volume = 0;
        const start = performance.now();
        const tick = (now) => {
            const vol = clamp((now - start) / 100 * targetVol);
            audio.volume = vol;
            if (vol < targetVol) fadeRAF = requestAnimationFrame(tick);
        };
        fadeRAF = requestAnimationFrame(tick);
    };

    const fadeOutAndPause = (pause) => {
        cancelAnimationFrame(fadeRAF);
        const startVol = audio.volume;
        const start = performance.now();
        const tick = (now) => {
            const vol = clamp(startVol * (1 - (now - start) / 100));
            audio.volume = vol;
            if (vol > 0) {
                fadeRAF = requestAnimationFrame(tick);
            } else {
                pause();
                audio.volume = 0.5;
            }
        };
        fadeRAF = requestAnimationFrame(tick);
    };

    const getPageButtons = () => Array.from(document.querySelectorAll('.track-play-btn'));

    const findPageButton = (url) => getPageButtons().find((btn) => btn.dataset.audio === url);

    const syncPageState = () => {
        const activeUrl = currentPlayIndex >= 0 ? tracks[currentPlayIndex]?.url : '';
        const isPlaying = playback.requested() && !audio.paused && !audio.ended;

        getPageButtons().forEach((btn) => {
            btn.classList.toggle('is-playing', Boolean(activeUrl) && btn.dataset.audio === activeUrl && isPlaying);
        });
    };

    const playback = window.createAudioPlayback(audio, {
        update(playing, loading) {
            pTitle.toggleAttribute('data-audio-loading', loading);
            syncPlayerUI(playing);
            syncPageState();
        },
        cancelFade: () => cancelAnimationFrame(fadeRAF),
        fadeOut: fadeOutAndPause,
    });

    const showPlayer = () => {
        clearTimeout(hideTimer);

        const shouldAnimate = playerUI.hidden || !playerUI.classList.contains('is-visible');
        playerUI.hidden = false;

        if (shouldAnimate) {
            playerUI.classList.remove('is-visible');
            void playerUI.offsetWidth;
            playerUI.classList.add('is-visible');
        }
    };

    const finalizeHide = () => {
        clearTimeout(hideTimer);

        if (playerUI.hidden || playerUI.classList.contains('is-visible')) return;

        currentPlayIndex = -1;
        tracks = [];
        audio.volume = 0.5;
        pProgBar.style.width = '0%';
        pTime.textContent = '0:00 / --:--';
        pTitleText.textContent = '';
        pTitle.removeAttribute('href');
        pTitle.removeAttribute('title');
        currentReleaseUrl = '';
        pProgContainer.setAttribute('aria-valuenow', '0');
        playerUI.hidden = true;
    };

    const hidePlayer = () => {
        const currentBtn = currentPlayIndex >= 0 ? findPageButton(tracks[currentPlayIndex]?.url) : null;

        if (currentBtn) {
            currentBtn.classList.remove('is-playing');
        }

        syncPlayerUI(false);
        playerUI.classList.remove('is-visible');
        clearTimeout(hideTimer);
        hideTimer = setTimeout(finalizeHide, 360);
    };

    playerUI.addEventListener('transitionend', (event) => {
        if (event.propertyName === 'opacity' && !playerUI.classList.contains('is-visible')) {
            finalizeHide();
        }
    });

    const startTrack = () => {
        const url = tracks[currentPlayIndex].url;
        playback.start(() => {
            if (audio.getAttribute('src') !== url || audio.error) audio.src = url;
        }, () => fadeIn(0.5));
        syncPageState();
    };

    const loadAndPlay = (index) => {
        if (!tracks[index]) return;

        clearTimeout(hideTimer);

        const previousUrl = currentPlayIndex >= 0 ? tracks[currentPlayIndex]?.url : '';
        const previousBtn = findPageButton(previousUrl);
        if (previousBtn) {
            previousBtn.classList.remove('is-playing');
        }

        currentPlayIndex = index;
        const track = tracks[index];

        pProgBar.style.width = '0%';
        pTime.textContent = '0:00 / --:--';
        pProgContainer.setAttribute('aria-valuenow', '0');
        pProgContainer.setAttribute('aria-disabled', 'true');
        pTitleText.textContent = track.title;
        pTitle.title = track.title;
        if (currentReleaseUrl) pTitle.href = currentReleaseUrl;
        showPlayer();

        startTrack();
        syncProgress();
    };

    const togglePlayPause = () => {
        if (currentPlayIndex < 0) return;

        if (playback.requested()) playback.stop(true);
        else startTrack();
    };

    const bindPageTracks = () => {
        if (!trackQuery.matches) return;

        getPageButtons().forEach((btn) => {
            if (btn.dataset.playerBound === 'true') return;
            btn.dataset.playerBound = 'true';

            btn.addEventListener('click', (event) => {
                event.stopPropagation();

                const buttons = getPageButtons();
                const index = buttons.indexOf(btn);
                if (index < 0) return;

                const isCurrent = currentPlayIndex >= 0
                    && tracks[currentPlayIndex]?.url === btn.dataset.audio
                    && !playerUI.hidden;

                if (isCurrent) {
                    togglePlayPause();
                    return;
                }

                currentReleaseUrl = document.querySelector('link[rel="canonical"]')?.href || window.location.href;

                tracks = buttons.map((button) => ({
                    btn: button,
                    url: button.dataset.audio,
                    title: button.dataset.title,
                }));

                loadAndPlay(index);
            });
        });

        syncPageState();
    };

    playPauseBtn.addEventListener('click', togglePlayPause);

    pTitle.addEventListener('click', (event) => {
        if (!pTitle.hasAttribute('href')) return;

        const target = new URL(pTitle.href, window.location.href);
        if (target.pathname === window.location.pathname && target.search === window.location.search) {
            event.preventDefault();
        }
    });

    document.getElementById('player-prev').addEventListener('click', () => {
        if (!tracks.length) return;
        const index = currentPlayIndex > 0 ? currentPlayIndex - 1 : tracks.length - 1;
        loadAndPlay(index);
    });

    document.getElementById('player-next').addEventListener('click', () => {
        if (!tracks.length) return;
        const index = currentPlayIndex < tracks.length - 1 ? currentPlayIndex + 1 : 0;
        loadAndPlay(index);
    });

    document.addEventListener('keydown', (event) => {
        if (event.defaultPrevented || event.code !== 'Space' || playerUI.hidden) return;

        const tag = document.activeElement?.tagName;
        if (['INPUT', 'TEXTAREA', 'SELECT', 'BUTTON', 'A'].includes(tag) || document.activeElement?.isContentEditable) return;

        event.preventDefault();
        window.finishPageEntrance?.();
        togglePlayPause();
    });

    const duration = () => audio.readyState >= 1 && Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : 0;
    const syncProgress = () => {
        if (currentPlayIndex < 0) return;
        const cur = audio.currentTime;
        const dur = duration();
        pTime.textContent = `${formatTime(cur)} / ${dur ? formatTime(dur) : '--:--'}`;
        pProgContainer.setAttribute('aria-disabled', String(!dur));

        if (!isDraggingProg && dur) {
            const percent = (cur / dur) * 100;
            pProgBar.style.width = `${percent}%`;
            pProgContainer.setAttribute('aria-valuenow', String(Math.round(percent)));
        }
    };
    for (const type of ['loadedmetadata', 'durationchange', 'timeupdate', 'seeked', 'emptied']) {
        audio.addEventListener(type, syncProgress);
    }

    audio.addEventListener('ended', () => {
        if (!audio.ended || !playback.requested()) return;

        if (currentPlayIndex >= 0 && currentPlayIndex < tracks.length - 1) {
            loadAndPlay(currentPlayIndex + 1);
            return;
        }

        playback.stop();
        hidePlayer();
    });

    const getClientX = (event) => event.touches ? event.touches[0].clientX : event.clientX;

    const updateProgress = (event) => {
        if (currentPlayIndex < 0 || !duration()) return;

        const rect = pProgContainer.getBoundingClientRect();
        if (!rect.width) return;

        let percent = (getClientX(event) - rect.left) / rect.width;
        percent = Math.max(0, Math.min(percent, 1));
        audio.currentTime = percent * audio.duration;
        pProgBar.style.width = `${percent * 100}%`;
        pProgContainer.setAttribute('aria-valuenow', String(Math.round(percent * 100)));
    };

    pProgContainer.addEventListener('mousedown', (event) => {
        isDraggingProg = true;
        pProgBar.style.transition = 'none';
        updateProgress(event);
    });

    pProgContainer.addEventListener('touchstart', (event) => {
        event.preventDefault();
        isDraggingProg = true;
        pProgBar.style.transition = 'none';
        updateProgress(event);
    }, { passive: false });

    pProgContainer.addEventListener('keydown', (event) => {
        if (currentPlayIndex < 0 || !duration()) return;
        if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;

        event.preventDefault();
        const step = event.key === 'ArrowRight' ? 5 : -5;
        audio.currentTime = Math.max(0, Math.min(audio.duration, audio.currentTime + step));
    });

    window.addEventListener('mousemove', (event) => {
        if (isDraggingProg) updateProgress(event);
    });

    window.addEventListener('touchmove', (event) => {
        if (isDraggingProg) updateProgress(event);
    }, { passive: true });

    window.addEventListener('mouseup', () => {
        if (!isDraggingProg) return;
        isDraggingProg = false;
        pProgBar.style.transition = '';
    });

    window.addEventListener('touchend', () => {
        if (!isDraggingProg) return;
        isDraggingProg = false;
        pProgBar.style.transition = '';
    });

    trackQuery.addEventListener('change', () => {
        if (trackQuery.matches) {
            bindPageTracks();
        } else if (!playerUI.hidden) {
            playback.stop();
            hidePlayer();
        }
    });

    bindPageTracks();

    window.headerPlayer = {
        refresh: bindPageTracks,
        isActive: () => !playerUI.hidden,
    };
});
