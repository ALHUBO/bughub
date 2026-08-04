import './global.css';

import { memo, useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Animated,
  Easing,
  FlatList,
  KeyboardAvoidingView,
  PanResponder,
  Platform,
  Pressable,
  RefreshControl,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { useEvent } from 'expo';
import { VideoView, useVideoPlayer } from 'expo-video';
import AsyncStorage from '@react-native-async-storage/async-storage';

const SERVER_CONFIG_KEY = 'bughub-server-config-v1';
const FIRST_PAGE_SIZE = 5;
const NEXT_PAGE_SIZE = 3;

let itemSequence = 0;

function buildServerUrl(host, port) {
  const normalizedHost = host
    .trim()
    .replace(/^https?:\/\//i, '')
    .replace(/\/+$/, '');
  const normalizedPort = Number(port);

  if (!normalizedHost || normalizedHost.includes('/')) {
    throw new Error('Ingresa una IP o host válido.');
  }
  if (!Number.isInteger(normalizedPort) || normalizedPort < 1 || normalizedPort > 65535) {
    throw new Error('El puerto debe estar entre 1 y 65535.');
  }

  return `http://${normalizedHost}:${normalizedPort}`;
}

async function fetchVideoItem(apiUrl) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 7000);
  let response;

  try {
    response = await fetch(`${apiUrl}/?t=${Date.now()}-${itemSequence}`, {
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    });
  } catch (error) {
    if (error.name === 'AbortError') throw new Error('El servidor tardó demasiado en responder.');
    throw new Error('No se pudo conectar con el servidor.');
  } finally {
    clearTimeout(timeout);
  }

  if (!response.ok) {
    throw new Error(`El servidor respondió HTTP ${response.status}`);
  }

  const payload = await response.json();
  if (payload?.type !== 'video' || typeof payload.hash !== 'string' || !payload.hash.trim()) {
    throw new Error('La raíz no devolvió { type: "video", hash: "..." }');
  }

  itemSequence += 1;
  return {
    id: payload.hash,
    feedKey: `${payload.hash}-${itemSequence}`,
    hash: payload.hash,
    uri: `${apiUrl}/stream/video/${encodeURIComponent(payload.hash)}`,
  };
}

function fetchPage(apiUrl, size) {
  return Promise.all(Array.from({ length: size }, () => fetchVideoItem(apiUrl)));
}

function formatTime(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const wholeSeconds = Math.floor(seconds);
  const minutes = Math.floor(wholeSeconds / 60);
  return `${minutes}:${String(wholeSeconds % 60).padStart(2, '0')}`;
}

function VideoProgressBar({ player, isActive }) {
  const { currentTime, bufferedPosition } = useEvent(player, 'timeUpdate', {
    currentTime: player.currentTime,
    bufferedPosition: 0,
  });
  const [trackWidth, setTrackWidth] = useState(0);
  const [scrubTime, setScrubTime] = useState(null);
  const playerRef = useRef(player);
  const activeRef = useRef(isActive);
  const trackWidthRef = useRef(trackWidth);
  const durationRef = useRef(0);
  const scrubTimeRef = useRef(null);
  const updateScrubRef = useRef(() => {});

  const duration = Number.isFinite(player.duration) && player.duration > 0 ? player.duration : 0;
  playerRef.current = player;
  activeRef.current = isActive;
  trackWidthRef.current = trackWidth;
  durationRef.current = duration;

  updateScrubRef.current = (locationX) => {
    if (trackWidthRef.current <= 0 || durationRef.current <= 0) return;
    const ratio = Math.max(0, Math.min(1, locationX / trackWidthRef.current));
    const nextTime = ratio * durationRef.current;
    scrubTimeRef.current = nextTime;
    setScrubTime(nextTime);
  };

  const finishScrubbing = () => {
    if (scrubTimeRef.current !== null) {
      playerRef.current.currentTime = scrubTimeRef.current;
    }
    scrubTimeRef.current = null;
    setScrubTime(null);
  };

  const panResponder = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => activeRef.current && durationRef.current > 0,
      onMoveShouldSetPanResponder: () => activeRef.current && durationRef.current > 0,
      onPanResponderGrant: (event) => updateScrubRef.current(event.nativeEvent.locationX),
      onPanResponderMove: (event) => updateScrubRef.current(event.nativeEvent.locationX),
      onPanResponderRelease: finishScrubbing,
      onPanResponderTerminate: finishScrubbing,
      onShouldBlockNativeResponder: () => true,
    }),
  ).current;

  const displayedTime = scrubTime ?? currentTime;
  const progress = duration > 0 ? Math.max(0, Math.min(1, displayedTime / duration)) : 0;
  const buffered = duration > 0 ? Math.max(0, Math.min(1, bufferedPosition / duration)) : 0;

  return (
    <View
      className="absolute inset-x-3 bottom-1 z-20 h-12 justify-end"
      onTouchStart={(event) => event.stopPropagation()}
      {...panResponder.panHandlers}
    >
      <View className="mb-1 flex-row justify-between px-0.5">
        <Text className="text-[10px] font-semibold text-white/90">{formatTime(displayedTime)}</Text>
        <Text className="text-[10px] font-semibold text-white/90">{formatTime(duration)}</Text>
      </View>
      <View
        className="h-5 justify-center"
        onLayout={(event) => setTrackWidth(event.nativeEvent.layout.width)}
      >
        <View className="h-1 w-full overflow-hidden rounded-full bg-white/30">
          <View className="absolute inset-y-0 left-0 bg-white/40" style={{ width: `${buffered * 100}%` }} />
          <View className="absolute inset-y-0 left-0 bg-[#fe2c55]" style={{ width: `${progress * 100}%` }} />
        </View>
        <View
          className="absolute h-3.5 w-3.5 rounded-full border border-white bg-[#fe2c55]"
          style={{ left: `${progress * 100}%`, transform: [{ translateX: -7 }] }}
        />
      </View>
    </View>
  );
}

function LikeBurst({ id, x, y, onComplete }) {
  const hearts = useRef(
    Array.from({ length: 7 }, (_, index) => ({
      id: index,
      progress: new Animated.Value(0),
      delay: Math.random() * 140,
      duration: 750 + Math.random() * 450,
      driftX: -90 + Math.random() * 180,
      rise: 120 + Math.random() * 150,
      startRotation: -45 + Math.random() * 90,
      endRotation: -180 + Math.random() * 360,
      size: 25 + Math.random() * 22,
    })),
  ).current;

  useEffect(() => {
    const animation = Animated.parallel(
      hearts.map((heart) =>
        Animated.timing(heart.progress, {
          toValue: 1,
          delay: heart.delay,
          duration: heart.duration,
          easing: Easing.out(Easing.cubic),
          useNativeDriver: true,
        }),
      ),
    );

    animation.start(({ finished }) => {
      if (finished) onComplete(id);
    });
    return () => animation.stop();
  }, [hearts, id, onComplete]);

  return hearts.map((heart) => (
    <Animated.Text
      key={heart.id}
      pointerEvents="none"
      style={{
        position: 'absolute',
        zIndex: 50,
        left: x - heart.size / 2,
        top: y - heart.size / 2,
        color: '#fe2c55',
        fontFamily: Platform.OS === 'android' ? 'sans-serif' : undefined,
        fontSize: heart.size,
        opacity: heart.progress.interpolate({
          inputRange: [0, 0.15, 0.72, 1],
          outputRange: [0, 1, 0.85, 0],
        }),
        transform: [
          {
            translateX: heart.progress.interpolate({
              inputRange: [0, 1],
              outputRange: [0, heart.driftX],
            }),
          },
          {
            translateY: heart.progress.interpolate({
              inputRange: [0, 1],
              outputRange: [0, -heart.rise],
            }),
          },
          {
            rotate: heart.progress.interpolate({
              inputRange: [0, 1],
              outputRange: [`${heart.startRotation}deg`, `${heart.endRotation}deg`],
            }),
          },
          {
            scale: heart.progress.interpolate({
              inputRange: [0, 0.22, 1],
              outputRange: [0.25, 1.2, 0.75],
            }),
          },
        ],
      }}
    >
      {'\u2665\uFE0E'}
    </Animated.Text>
  ));
}

const FeedVideo = memo(function FeedVideo({
  item,
  isActive,
  isLiked,
  isMuted,
  isUiVisible,
  height,
  isLandscape,
  onToggleMuted,
  onToggleLike,
  onLike,
  onToggleUi,
}) {
  const player = useVideoPlayer(item.uri, (instance) => {
    instance.loop = true;
    instance.muted = isMuted;
  });
  const { status, error } = useEvent(player, 'statusChange', {
    status: player.status,
    error: null,
  });
  const { isPlaying } = useEvent(player, 'playingChange', {
    isPlaying: player.playing,
  });
  const ignoreNextPressRef = useRef(false);
  const longPressResetRef = useRef(null);
  const lastTapRef = useRef({ time: 0, x: 0, y: 0 });
  const singleTapTimerRef = useRef(null);
  const [likeBursts, setLikeBursts] = useState([]);
  const removeLikeBurst = useCallback((burstId) => {
    setLikeBursts((current) => current.filter((burst) => burst.id !== burstId));
  }, []);

  useEffect(
    () => () => {
      clearTimeout(longPressResetRef.current);
      clearTimeout(singleTapTimerRef.current);
    },
    [],
  );

  useEffect(() => {
    player.muted = isMuted;
  }, [isMuted, player]);

  useEffect(() => {
    player.timeUpdateEventInterval = isActive ? 0.25 : 0;
  }, [isActive, player]);

  useEffect(() => {
    if (!isActive) {
      player.pause();
      return;
    }

    if (status === 'readyToPlay') player.play();
  }, [isActive, player, status]);

  return (
    <Pressable
      className="relative w-full overflow-hidden bg-neutral-950"
      style={{ height }}
      delayLongPress={450}
      onLongPress={() => {
        ignoreNextPressRef.current = true;
        clearTimeout(singleTapTimerRef.current);
        lastTapRef.current.time = 0;
        clearTimeout(longPressResetRef.current);
        longPressResetRef.current = setTimeout(() => {
          ignoreNextPressRef.current = false;
        }, 700);
        onToggleUi();
      }}
      onPress={(event) => {
        if (ignoreNextPressRef.current) {
          ignoreNextPressRef.current = false;
          clearTimeout(longPressResetRef.current);
          return;
        }

        const now = Date.now();
        const { locationX: x, locationY: y } = event.nativeEvent;
        const previousTap = lastTapRef.current;
        const isDoubleTap =
          now - previousTap.time < 300 &&
          Math.hypot(x - previousTap.x, y - previousTap.y) < 90;

        if (isDoubleTap) {
          clearTimeout(singleTapTimerRef.current);
          lastTapRef.current.time = 0;
          onLike(item.id);
          setLikeBursts((current) => [
            ...current,
            { id: `${now}-${Math.random()}`, x, y },
          ]);
          return;
        }

        lastTapRef.current = { time: now, x, y };
        clearTimeout(singleTapTimerRef.current);
        singleTapTimerRef.current = setTimeout(() => {
          lastTapRef.current.time = 0;
          if (!isActive || status !== 'readyToPlay') return;
          if (player.playing) player.pause();
          else player.play();
        }, 300);
      }}
    >
      <VideoView
        player={player}
        pointerEvents="none"
        style={{ position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 }}
        contentFit="contain"
        nativeControls={false}
        surfaceType="textureView"
      />

      {(status === 'loading' || status === 'idle') && (
        <View className="absolute inset-0 items-center justify-center bg-black/20 px-7">
          <ActivityIndicator color="#fff" size="large" />
        </View>
      )}

      {status === 'error' && (
        <View className="absolute inset-0 items-center justify-center bg-black/40 px-7">
          <Text className="mb-2 text-center text-xl font-extrabold text-white">
            No se pudo reproducir
          </Text>
          <Text className="text-center text-white/80">
            {error?.message || 'El stream no está disponible.'}
          </Text>
        </View>
      )}

      {likeBursts.map((burst) => (
        <LikeBurst
          key={burst.id}
          id={burst.id}
          x={burst.x}
          y={burst.y}
          onComplete={removeLikeBurst}
        />
      ))}

      {isUiVisible && (
        <>
          {!isPlaying && status === 'readyToPlay' && isActive && (
            <View pointerEvents="none" className="absolute inset-0 items-center justify-center">
              <View className="h-20 w-20 items-center justify-center rounded-full bg-black/45">
                <Text className="ml-1 text-4xl text-white">▶</Text>
              </View>
            </View>
          )}

          <View pointerEvents="none" className="absolute inset-x-0 top-0 h-32 bg-black/20" />
          <View pointerEvents="none" className="absolute inset-x-0 bottom-0 h-56 bg-black/30" />

          <View
            className={`absolute left-4 right-24 ${isLandscape ? 'bottom-12' : 'bottom-16'}`}
          >
            <Text className="mb-2 text-lg font-extrabold text-white">@stream</Text>
            <Text className="mb-1 text-[15px] leading-5 text-white">Video servido desde localhost</Text>
            <Text numberOfLines={1} className="text-sm text-white/80">#{item.hash}</Text>
          </View>

          <View
            className={`absolute right-2.5 w-[68px] items-center ${
              isLandscape ? 'bottom-12' : 'bottom-14'
            }`}
          >
            <View className="mb-5 h-[50px] w-[50px] items-center justify-center rounded-full border-2 border-white bg-[#fe2c55]">
              <Text className="text-xl font-black text-white">S</Text>
            </View>
            <Pressable
              className="items-center active:scale-90"
              onPress={(event) => {
                event.stopPropagation();
                onToggleLike(item.id);
              }}
            >
              <Text
                className="text-4xl leading-10"
                style={{
                  color: isLiked ? '#fe2c55' : '#ffffff',
                  fontFamily: Platform.OS === 'android' ? 'sans-serif' : undefined,
                }}
              >
                {'\u2665\uFE0E'}
              </Text>
              <Text className="mb-3 text-[10px] font-bold text-white">Me gusta</Text>
            </Pressable>
            <Text className="text-3xl leading-10 text-white">●</Text>
            <Text className="mb-3 text-[10px] font-bold text-white">Comentar</Text>
            <Text className="text-4xl leading-10 text-white">↗</Text>
            <Text className="mb-3 text-[10px] font-bold text-white">Compartir</Text>
            <Pressable
              className="mt-1 h-10 w-10 items-center justify-center rounded-full bg-black/25 active:opacity-60"
              onPress={(event) => {
                event.stopPropagation();
                onToggleMuted();
              }}
            >
              <Text className="text-2xl">{isMuted ? '🔇' : '🔊'}</Text>
            </Pressable>
          </View>

          <VideoProgressBar player={player} isActive={isActive} />
        </>
      )}
    </Pressable>
  );
});

function TopNavigation({ activeScreen, canOpenFeed, isLandscape, onOpenSettings, onOpenFeed }) {
  return (
    <View
      className={`absolute inset-x-0 z-50 flex-row items-center justify-center gap-7 ${
        isLandscape ? 'top-3' : 'top-14'
      }`}
    >
      <Pressable className="items-center py-2" onPress={onOpenSettings}>
        <Text
          className={`text-base font-bold ${
            activeScreen === 'settings' ? 'text-white' : 'text-white/65'
          }`}
        >
          Configuración
        </Text>
        {activeScreen === 'settings' && <View className="mt-1.5 h-0.5 w-7 rounded-full bg-white" />}
      </Pressable>

      <Pressable
        className="items-center py-2"
        disabled={!canOpenFeed}
        onPress={onOpenFeed}
      >
        <Text
          className={`text-lg font-extrabold ${
            !canOpenFeed
              ? 'text-white/25'
              : activeScreen === 'feed'
                ? 'text-white'
                : 'text-white/65'
          }`}
        >
          Para ti
        </Text>
        {activeScreen === 'feed' && <View className="mt-1.5 h-0.5 w-6 rounded-full bg-white" />}
      </Pressable>
    </View>
  );
}

function ConfigurationScreen({
  host,
  port,
  error,
  isSaving,
  canOpenFeed,
  canForget,
  isLandscape,
  onChangeHost,
  onChangePort,
  onSave,
  onForget,
  onOpenFeed,
}) {
  return (
    <KeyboardAvoidingView
      className="flex-1 bg-neutral-950"
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <StatusBar style="light" />
      <TopNavigation
        activeScreen="settings"
        canOpenFeed={canOpenFeed}
        isLandscape={isLandscape}
        onOpenSettings={() => {}}
        onOpenFeed={onOpenFeed}
      />

      <View className={`flex-1 items-center justify-center px-6 ${isLandscape ? 'pt-14' : 'pt-24'}`}>
        <View className="w-full max-w-md rounded-3xl border border-white/10 bg-white/5 p-6">
          <Text className="text-2xl font-black text-white">Servidor de videos</Text>
          <Text className="mt-2 text-sm leading-5 text-white/60">
            La raíz debe responder con un objeto de video válido antes de habilitar el feed.
          </Text>

          <Text className="mb-2 mt-6 text-xs font-bold uppercase tracking-widest text-white/55">
            IP o host
          </Text>
          <TextInput
            className="rounded-xl border border-white/15 bg-black/40 px-4 py-3.5 text-base text-white"
            value={host}
            onChangeText={onChangeHost}
            placeholder="127.0.0.1"
            placeholderTextColor="rgba(255,255,255,0.3)"
            autoCapitalize="none"
            autoCorrect={false}
            editable={!isSaving}
          />

          <Text className="mb-2 mt-4 text-xs font-bold uppercase tracking-widest text-white/55">
            Puerto
          </Text>
          <TextInput
            className="rounded-xl border border-white/15 bg-black/40 px-4 py-3.5 text-base text-white"
            value={port}
            onChangeText={onChangePort}
            placeholder="8080"
            placeholderTextColor="rgba(255,255,255,0.3)"
            keyboardType="number-pad"
            editable={!isSaving}
          />

          {!!error && (
            <Text className="mt-4 rounded-xl bg-red-950/80 p-3 text-sm leading-5 text-red-200">
              {error}
            </Text>
          )}

          <Pressable
            className={`mt-6 items-center rounded-xl bg-[#fe2c55] px-5 py-4 ${
              isSaving ? 'opacity-50' : 'active:opacity-70'
            }`}
            disabled={isSaving}
            onPress={onSave}
          >
            {isSaving ? (
              <ActivityIndicator color="#fff" />
            ) : (
              <Text className="text-base font-extrabold text-white">Probar y guardar</Text>
            )}
          </Pressable>

          {canForget && (
            <Pressable
              className="mt-3 items-center rounded-xl border border-red-500/40 px-5 py-3.5 active:bg-red-950/40"
              disabled={isSaving}
              onPress={onForget}
            >
              <Text className="font-bold text-red-300">Olvidar servidor</Text>
            </Pressable>
          )}
        </View>
      </View>
    </KeyboardAvoidingView>
  );
}

export default function App() {
  const { height, width } = useWindowDimensions();
  const isLandscape = width > height;
  const [videos, setVideos] = useState([]);
  const [activeIndex, setActiveIndex] = useState(0);
  const [isMuted, setIsMuted] = useState(false);
  const [isUiVisible, setIsUiVisible] = useState(true);
  const [likedVideoIds, setLikedVideoIds] = useState(() => new Set());
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [isBootstrapping, setIsBootstrapping] = useState(true);
  const [activeScreen, setActiveScreen] = useState('settings');
  const [serverUrl, setServerUrl] = useState(null);
  const [hasStoredConfig, setHasStoredConfig] = useState(false);
  const [host, setHost] = useState('127.0.0.1');
  const [port, setPort] = useState('8080');
  const [configError, setConfigError] = useState('');
  const [isSavingConfig, setIsSavingConfig] = useState(false);
  const [error, setError] = useState('');
  const loadingMoreRef = useRef(false);
  const listRef = useRef(null);
  const activeIndexRef = useRef(0);
  const previousLayoutRef = useRef({ height, width });

  const loadInitial = useCallback(async () => {
    if (!serverUrl) return;
    setError('');
    try {
      const page = await fetchPage(serverUrl, FIRST_PAGE_SIZE);
      setVideos(page);
      setLikedVideoIds(new Set());
      activeIndexRef.current = 0;
      setActiveIndex(0);
    } catch (requestError) {
      setError(requestError.message || 'No se pudo conectar con el servidor.');
    } finally {
      setIsRefreshing(false);
    }
  }, [serverUrl]);

  useEffect(() => {
    let isMounted = true;

    async function bootstrapServer() {
      try {
        const storedValue = await AsyncStorage.getItem(SERVER_CONFIG_KEY);
        if (!storedValue || !isMounted) return;

        setHasStoredConfig(true);
        const storedConfig = JSON.parse(storedValue);
        setHost(storedConfig.host || '127.0.0.1');
        setPort(String(storedConfig.port || '8080'));

        const url = buildServerUrl(storedConfig.host, storedConfig.port);
        const firstVideo = await fetchVideoItem(url);
        if (!isMounted) return;

        setServerUrl(url);
        setVideos([firstVideo]);
        setActiveScreen('feed');
        setConfigError('');

        try {
          const rest = await fetchPage(url, FIRST_PAGE_SIZE - 1);
          if (isMounted) setVideos((current) => [...current, ...rest]);
        } catch (requestError) {
          if (isMounted) setError(requestError.message);
        }
      } catch (requestError) {
        if (isMounted) {
          setServerUrl(null);
          setActiveScreen('settings');
          setConfigError(
            requestError.message || 'La configuración guardada no responde correctamente.',
          );
        }
      } finally {
        if (isMounted) setIsBootstrapping(false);
      }
    }

    bootstrapServer();
    return () => {
      isMounted = false;
    };
  }, []);

  useEffect(() => {
    const previousLayout = previousLayoutRef.current;
    if (previousLayout.height === height && previousLayout.width === width) return;

    previousLayoutRef.current = { height, width };
    const targetIndex = Math.min(activeIndexRef.current, Math.max(0, videos.length - 1));
    const frame = requestAnimationFrame(() => {
      listRef.current?.scrollToOffset({ offset: targetIndex * height, animated: false });
    });

    return () => cancelAnimationFrame(frame);
  }, [height, videos.length, width]);

  const loadMore = useCallback(async () => {
    if (loadingMoreRef.current || videos.length === 0 || !serverUrl) return;
    loadingMoreRef.current = true;

    try {
      const page = await fetchPage(serverUrl, NEXT_PAGE_SIZE);
      setVideos((current) => [...current, ...page]);
      setError('');
    } catch (requestError) {
      setError(requestError.message || 'No se pudieron cargar más videos.');
    } finally {
      loadingMoreRef.current = false;
    }
  }, [serverUrl, videos.length]);

  const onRefresh = useCallback(() => {
    setIsRefreshing(true);
    loadInitial();
  }, [loadInitial]);

  const toggleMuted = useCallback(() => {
    setIsMuted((current) => !current);
  }, []);

  const toggleUi = useCallback(() => {
    setIsUiVisible((current) => !current);
  }, []);

  const toggleLike = useCallback((videoId) => {
    setLikedVideoIds((current) => {
      const next = new Set(current);
      if (next.has(videoId)) next.delete(videoId);
      else next.add(videoId);
      return next;
    });
  }, []);

  const likeVideo = useCallback((videoId) => {
    setLikedVideoIds((current) => {
      if (current.has(videoId)) return current;
      const next = new Set(current);
      next.add(videoId);
      return next;
    });
  }, []);

  const saveServerConfig = useCallback(async () => {
    setIsSavingConfig(true);
    setConfigError('');

    try {
      const normalizedHost = host
        .trim()
        .replace(/^https?:\/\//i, '')
        .replace(/\/+$/, '');
      const normalizedPort = String(Number(port));
      const url = buildServerUrl(normalizedHost, normalizedPort);
      const firstVideo = await fetchVideoItem(url);

      await AsyncStorage.setItem(
        SERVER_CONFIG_KEY,
        JSON.stringify({ host: normalizedHost, port: normalizedPort }),
      );

      setHost(normalizedHost);
      setPort(normalizedPort);
      setHasStoredConfig(true);
      setServerUrl(url);
      setVideos([firstVideo]);
      setLikedVideoIds(new Set());
      activeIndexRef.current = 0;
      setActiveIndex(0);
      setError('');
      setActiveScreen('feed');

      try {
        const rest = await fetchPage(url, FIRST_PAGE_SIZE - 1);
        setVideos((current) => [...current, ...rest]);
      } catch (requestError) {
        setError(requestError.message || 'No se pudieron cargar mas videos.');
      }
    } catch (requestError) {
      setActiveScreen('settings');
      setConfigError(requestError.message || 'El servidor no responde con un video valido.');
    } finally {
      setIsSavingConfig(false);
    }
  }, [host, port]);

  const forgetServer = useCallback(async () => {
    setIsSavingConfig(true);

    try {
      await AsyncStorage.removeItem(SERVER_CONFIG_KEY);
      setHasStoredConfig(false);
      setServerUrl(null);
      setVideos([]);
      setLikedVideoIds(new Set());
      activeIndexRef.current = 0;
      setActiveIndex(0);
      setActiveScreen('settings');
      setHost('127.0.0.1');
      setPort('8080');
      setConfigError('');
      setError('');
    } catch (storageError) {
      setConfigError(storageError.message || 'No se pudo olvidar la configuracion.');
    } finally {
      setIsSavingConfig(false);
    }
  }, []);

  const viewabilityConfig = useRef({ itemVisiblePercentThreshold: 80 }).current;
  const onViewableItemsChanged = useRef(({ viewableItems }) => {
    const firstVisible = viewableItems.find((entry) => entry.isViewable);
    if (typeof firstVisible?.index === 'number') {
      activeIndexRef.current = firstVisible.index;
      setActiveIndex(firstVisible.index);
    }
  }).current;

  const renderVideoItem = useCallback(
    ({ item, index }) => {
      if (Math.abs(index - activeIndex) > 2) {
        return <View className="w-full bg-black" style={{ height }} />;
      }

      return (
        <FeedVideo
          item={item}
          isActive={index === activeIndex}
          isLiked={likedVideoIds.has(item.id)}
          isMuted={isMuted}
          isUiVisible={isUiVisible}
          height={height}
          isLandscape={isLandscape}
          onToggleMuted={toggleMuted}
          onToggleLike={toggleLike}
          onLike={likeVideo}
          onToggleUi={toggleUi}
        />
      );
    },
    [
      activeIndex,
      height,
      isLandscape,
      isMuted,
      isUiVisible,
      likeVideo,
      likedVideoIds,
      toggleLike,
      toggleMuted,
      toggleUi,
    ],
  );

  if (isBootstrapping) {
    return (
      <View className="flex-1 items-center justify-center bg-neutral-950 px-7">
        <StatusBar style="light" />
        <ActivityIndicator color="#fff" size="large" />
        <Text className="mt-4 text-center text-white/80">Cargando videos…</Text>
      </View>
    );
  }

  if (activeScreen === 'settings' || !serverUrl) {
    return (
      <ConfigurationScreen
        host={host}
        port={port}
        error={configError}
        isSaving={isSavingConfig}
        canOpenFeed={!!serverUrl && videos.length > 0}
        canForget={hasStoredConfig}
        isLandscape={isLandscape}
        onChangeHost={setHost}
        onChangePort={setPort}
        onSave={saveServerConfig}
        onForget={forgetServer}
        onOpenFeed={() => {
          if (serverUrl && videos.length > 0) setActiveScreen('feed');
        }}
      />
    );
  }

  if (videos.length === 0) {
    return (
      <View className="flex-1 items-center justify-center bg-neutral-950 px-7">
        <StatusBar style="light" />
        <Text className="mb-2 text-center text-xl font-extrabold text-white">
          Sin conexión al servidor
        </Text>
        <Text className="mt-2 text-center text-white/80">{error}</Text>
        <Text className="mt-2 text-sm text-cyan-300">{serverUrl}</Text>
        <Pressable
          className="mt-6 rounded-lg bg-[#fe2c55] px-7 py-3 active:opacity-70"
          onPress={() => {
            setActiveScreen('settings');
          }}
        >
          <Text className="text-base font-extrabold text-white">Reintentar</Text>
        </Pressable>
      </View>
    );
  }

  return (
    <View className="flex-1 bg-black">
      <StatusBar style="light" hidden={!isUiVisible} />
      <FlatList
        ref={listRef}
        data={videos}
        extraData={`${width}:${height}:${activeIndex}:${isMuted}:${isUiVisible}:${likedVideoIds.size}`}
        keyExtractor={(item) => item.feedKey}
        renderItem={renderVideoItem}
        pagingEnabled
        decelerationRate="fast"
        showsVerticalScrollIndicator={false}
        onEndReached={loadMore}
        onEndReachedThreshold={1.5}
        onViewableItemsChanged={onViewableItemsChanged}
        viewabilityConfig={viewabilityConfig}
        initialNumToRender={2}
        maxToRenderPerBatch={3}
        windowSize={5}
        removeClippedSubviews={Platform.OS === 'android'}
        getItemLayout={(_, index) => ({ length: height, offset: height * index, index })}
        refreshControl={
          <RefreshControl refreshing={isRefreshing} onRefresh={onRefresh} tintColor="#fff" />
        }
      />
      {isUiVisible && (
        <TopNavigation
          activeScreen="feed"
          canOpenFeed
          isLandscape={isLandscape}
          onOpenSettings={() => setActiveScreen('settings')}
          onOpenFeed={() => {}}
        />
      )}
      {isUiVisible && !!error && (
        <Pressable
          className="absolute bottom-5 left-5 right-5 rounded-xl bg-red-700/95 p-3 active:opacity-80"
          onPress={loadMore}
        >
          <Text className="text-center text-xs font-semibold text-white">
            {error} Toca para reintentar.
          </Text>
        </Pressable>
      )}
    </View>
  );
}
