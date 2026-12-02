window.pageReady(() => {
  const players = document.querySelectorAll('.inline-audio-player');
  if (players.length === 0) return;

  const formatTime = (sec) => {
    if (isNaN(sec)) return '0:00';
    const m = Math.floor(sec / 60);
    const s = Math.floor(sec % 60).toString().padStart(2, '0');
    return `${m}:${s}`;
  };

  let activeDrag = null;
  const getClientX = (e) => e.touches ? e.touches[0].clientX : e.clientX;

  const onDragMove = (e) => {
    if (!activeDrag) return;
    const { audio, progressContainer, seek } = activeDrag;
    const rect = progressContainer.getBoundingClientRect();
    let percent = (getClientX(e) - rect.left) / rect.width;
    percent = Math.max(0, Math.min(percent, 1));
    seek(percent * audio.duration);
  };

  const onDragEnd = () => {
    if (!activeDrag) return;
    activeDrag.progressFill.style.transition = '';
    activeDrag = null;
  };

  const pageSignal = window.__pageAbort?.signal;
  window.addEventListener('mousemove', onDragMove, { passive: true, signal: pageSignal });
  window.addEventListener('mouseup', onDragEnd, { signal: pageSignal });
  window.addEventListener('touchmove', onDragMove, { passive: true, signal: pageSignal });
  window.addEventListener('touchend', onDragEnd, { signal: pageSignal });
  pageSignal?.addEventListener('abort', onDragEnd, { once: true });

  const clamp = (v) => Math.max(0, Math.min(1, v));

  const fadeIn = (audio, targetVol, rafRef) => {
    cancelAnimationFrame(rafRef.id);
    audio.volume = 0;
    const start = performance.now();
    const tick = (now) => {
      const vol = clamp((now - start) / 100 * targetVol);
      audio.volume = vol;
      if (vol < targetVol) rafRef.id = requestAnimationFrame(tick);
    };
    rafRef.id = requestAnimationFrame(tick);
  };

  const fadeOutAndPause = (audio, rafRef, pause) => {
    cancelAnimationFrame(rafRef.id);
    const startVol = audio.volume;
    const start = performance.now();
    const tick = (now) => {
      const vol = clamp(startVol * (1 - (now - start) / 100));
      audio.volume = vol;
      if (vol > 0) {
        rafRef.id = requestAnimationFrame(tick);
      } else {
        pause();
        audio.volume = 1;
      }
    };
    rafRef.id = requestAnimationFrame(tick);
  };

  const hasHover = matchMedia('(hover: hover)').matches;

  players.forEach(player => {
    const src = player.dataset.src;
    const audio = new Audio();
    audio.preload = 'metadata';
    const fadeRAF = { id: null };

    const playBtn = player.querySelector('.inline-audio-play-btn');
    const iconPlay = player.querySelector('.inline-audio-icon-play');
    const iconPause = player.querySelector('.inline-audio-icon-pause');
    const titleEl = player.querySelector('.inline-audio-title');
    const titleWrapper = player.querySelector('.inline-audio-title-wrapper');
    const timeEl = player.querySelector('.inline-audio-time');
    const progressFill = player.querySelector('.inline-audio-progress-fill');
    const progressContainer = player.querySelector('.inline-audio-progress-container');

    const setPlaying = (playing) => {
      if (playing) {
        iconPlay.classList.add('hidden');
        iconPause.classList.remove('hidden');
        player.classList.add('is-playing');
      } else {
        iconPlay.classList.remove('hidden');
        iconPause.classList.add('hidden');
        player.classList.remove('is-playing');
      }
    };

    let marqueeFromPos = 0;
    const options = { signal: pageSignal };

    const playback = window.createAudioPlayback(audio, {
      signal: pageSignal,
      update(playing, loading) {
        if (marqueeRunning && (!playing || loading)) marqueeFromPos = captureMarqueePos();
        titleEl.toggleAttribute('data-audio-loading', loading);
        setPlaying(playing);
        if (playing && !loading) {
          if (!marqueeRunning) startMarquee(marqueeFromPos);
        } else {
          stopMarquee();
          if (loading) titleEl.style.transform = '';
        }
      },
      cancelFade: () => cancelAnimationFrame(fadeRAF.id),
      fadeOut: pause => fadeOutAndPause(audio, fadeRAF, pause),
    });

    playBtn.addEventListener('click', () => {
      if (playback.requested()) playback.stop(true);
      else playback.start(() => {
        if (!audio.hasAttribute('src') || audio.error) audio.src = src;
      }, () => fadeIn(audio, 1, fadeRAF));
    }, options);

    audio.addEventListener('ended', () => {
      if (!audio.ended || !playback.requested()) return;
      playback.stop();
      marqueeFromPos = 0;
      titleEl.style.transform = '';
      audio.currentTime = 0;
      syncProgress(true);
      audio.volume = 1;
    }, options);

    let marqueeRAF = null;
    let marqueeRunning = false;
    let marqueeStartTime = 0;
    let marqueePaused = false;
    let marqueePauseStart = 0;

    const easeInOut = (t) => t < 0.5 ? 2 * t * t : -1 + (4 - 2 * t) * t;
    const easeInOutInv = (p) => p < 0.5 ? Math.sqrt(p / 2) : 1 - Math.sqrt((1 - p) / 2);

    const startMarquee = (fromPos = 0) => {
      stopMarquee();
      marqueeRunning = true;
      marqueeFromPos = 0;

      const overspill = titleEl.scrollWidth - titleWrapper.clientWidth;
      if (overspill <= 0) {
        titleEl.style.transform = '';
        return;
      }

      const totalDur = Math.max(6, overspill * 0.05) * 1000;
      const hold0 = totalDur * 0.05;
      const leftDur = totalDur * 0.40;
      const holdEnd = totalDur * 0.10;
      const rightDur = totalDur * 0.40;

      marqueeStartTime = performance.now();
      if (fromPos < 0) {
        const p = Math.abs(fromPos) / overspill;
        marqueeStartTime -= hold0 + easeInOutInv(p) * leftDur;
      }

      const tick = (now) => {
        if (!marqueeRunning) return;
        if (marqueePaused) {
          marqueeRAF = requestAnimationFrame(tick);
          return;
        }
        const elapsed = (now - marqueeStartTime) % totalDur;
        let p;

        if (elapsed < hold0) {
          p = 0;
        } else if (elapsed < hold0 + leftDur) {
          p = easeInOut((elapsed - hold0) / leftDur);
        } else if (elapsed < hold0 + leftDur + holdEnd) {
          p = 1;
        } else if (elapsed < hold0 + leftDur + holdEnd + rightDur) {
          p = 1 - easeInOut((elapsed - hold0 - leftDur - holdEnd) / rightDur);
        } else {
          p = 0;
        }

        titleEl.style.transform = `translateX(${-p * overspill}px)`;
        marqueeRAF = requestAnimationFrame(tick);
      };

      marqueeRAF = requestAnimationFrame(tick);
    };

    const stopMarquee = () => {
      marqueeRunning = false;
      if (marqueeRAF) {
        cancelAnimationFrame(marqueeRAF);
        marqueeRAF = null;
      }
    };

    const captureMarqueePos = () => {
      const matrix = getComputedStyle(titleEl).transform;
      const match = matrix.match(/matrix\(([^)]+)\)/);
      if (match) {
        const v = match[1].split(',').map(parseFloat);
        return v[4] || 0;
      }
      return 0;
    };

     
    if (hasHover) {
      titleWrapper.addEventListener('mouseenter', () => {
        marqueePaused = true;
        marqueePauseStart = performance.now();
      }, options);
      titleWrapper.addEventListener('mouseleave', () => {
        if (marqueePaused) {
          marqueePaused = false;
          marqueeStartTime += performance.now() - marqueePauseStart;
        }
      }, options);
    }

    const duration = () => audio.readyState >= 1 && Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : 0;
    const syncProgress = (updateFill = false) => {
      const dur = duration();
      const cur = dur ? Math.max(0, Math.min(audio.currentTime, dur)) : 0;
      const time = `${formatTime(cur)} / ${dur ? formatTime(dur) : '--:--'}`;
      timeEl.textContent = time;
      progressContainer.setAttribute('aria-valuemax', String(dur));
      progressContainer.setAttribute('aria-valuenow', String(Math.floor(cur)));
      progressContainer.setAttribute('aria-valuetext', time);
      progressContainer.setAttribute('aria-disabled', String(!dur));
      if (updateFill || activeDrag?.audio !== audio) {
        progressFill.style.width = `${dur ? cur / dur * 100 : 0}%`;
      }
    };
    const seek = time => {
      const dur = duration();
      if (!dur || !Number.isFinite(time)) return;
      audio.currentTime = Math.max(0, Math.min(time, dur));
      syncProgress(true);
    };
    for (const type of ['loadedmetadata', 'durationchange', 'timeupdate', 'seeked', 'emptied']) {
      audio.addEventListener(type, () => syncProgress(), options);
    }
    progressContainer.addEventListener('keydown', e => {
      if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      let time;
      switch (e.key) {
        case 'ArrowLeft': case 'ArrowDown': time = audio.currentTime - 5; break;
        case 'ArrowRight': case 'ArrowUp': time = audio.currentTime + 5; break;
        case 'Home': time = 0; break;
        case 'End': time = duration(); break;
        default: return;
      }
      if (!duration()) return;
      e.preventDefault();
      seek(time);
    }, options);

    const onDragStart = (e) => {
      progressFill.style.transition = 'none';
      activeDrag = { audio, progressFill, progressContainer, seek };
      onDragMove(e);
    };

    progressContainer.addEventListener('mousedown', onDragStart, options);
    progressContainer.addEventListener('touchstart', (e) => {
      e.preventDefault();
      onDragStart(e);
    }, { passive: false, signal: pageSignal });
    pageSignal?.addEventListener('abort', () => {
      playback.stop();
      if (audio.hasAttribute('src')) {
        audio.removeAttribute('src');
        audio.load();
      }
    }, { once: true });
  });
});
