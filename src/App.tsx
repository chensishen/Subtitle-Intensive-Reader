import React, { useState, useRef, useEffect } from 'react';
import { Upload, EyeOff, Eye, Repeat, Play, Pause, SkipBack, SkipForward, Settings2 } from 'lucide-react';
import { cn } from './lib/utils';

// Types
type Subtitle = {
  id: number;
  startTime: number;
  endTime: number;
  text: string;
};

type Mode = 'reading' | 'intensive';
type IntervalType = 'none' | 'infinite' | 'multiplier' | 'seconds';

// Helper: parse SRT/VTT
function parseSubtitles(text: string): Subtitle[] {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const subs: Subtitle[] = [];
  let i = 0;
  
  const timeToSeconds = (timeStr: string) => {
    const parts = timeStr.replace(',', '.').split(':');
    if (parts.length === 3) {
      return parseInt(parts[0]) * 3600 + parseInt(parts[1]) * 60 + parseFloat(parts[2]);
    } else if (parts.length === 2) {
      return parseInt(parts[0]) * 60 + parseFloat(parts[1]);
    }
    return parseFloat(timeStr);
  };

  while (i < lines.length) {
    const line = lines[i].trim();
    if (!line || line.startsWith('WEBVTT')) {
      i++;
      continue;
    }
    
    // Skip index number if present
    if (/^\d+$/.test(line)) {
      i++;
    }
    
    if (i >= lines.length) break;
    
    const timeMatch = lines[i].match(/(\d{2}:\d{2}:\d{2}[.,]\d{3}|\d{2}:\d{2}[.,]\d{3})\s*-->\s*(\d{2}:\d{2}:\d{2}[.,]\d{3}|\d{2}:\d{2}[.,]\d{3})/);
    if (timeMatch) {
      const startTime = timeToSeconds(timeMatch[1]);
      const endTime = timeToSeconds(timeMatch[2]);
      i++;
      
      let text = '';
      while (i < lines.length && lines[i].trim() !== '') {
        text += lines[i] + '\n';
        i++;
      }
      
      subs.push({
        id: subs.length,
        startTime,
        endTime,
        text: text.trim()
      });
    } else {
      i++;
    }
  }
  return subs;
}

function formatTime(seconds: number) {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = Math.floor(seconds % 60);
  
  if (h > 0) {
    return `${h.toString().padStart(2, '0')}:${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
  }
  return `${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
}

export default function App() {
  const [mediaUrl, setMediaUrl] = useState<string | null>(null);
  const [mediaType, setMediaType] = useState<'video' | 'audio'>('video');
  const [subtitles, setSubtitles] = useState<Subtitle[]>([]);
  
  const [currentTime, setCurrentTime] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [playbackRate, setPlaybackRate] = useState(1);
  
  const [mode, setMode] = useState<Mode>('reading');
  const [isBlurred, setIsBlurred] = useState(false);
  
  // Intensive mode settings
  const [loopCount, setLoopCount] = useState<number>(0); // 0 = infinite
  const [intervalType, setIntervalType] = useState<IntervalType>('none');
  const [intervalValue, setIntervalValue] = useState<number>(1);
  const [autoAdvance, setAutoAdvance] = useState(true);
  
  // Active subtitle tracking
  const [activeIndex, setActiveIndex] = useState<number>(-1);
  const [loopRange, setLoopRange] = useState<[number, number] | null>(null);
  
  const mediaRef = useRef<HTMLVideoElement | HTMLAudioElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const loopStateRef = useRef({
    count: 0,
    isWaiting: false,
    timeoutId: null as NodeJS.Timeout | null,
    pendingAdvance: false
  });

  const handleMediaUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      const url = URL.createObjectURL(file);
      setMediaUrl(url);
      setMediaType(file.type.startsWith('audio') ? 'audio' : 'video');
    }
  };

  const handleSubtitleUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      const reader = new FileReader();
      reader.onload = (e) => {
        const text = e.target?.result as string;
        const parsed = parseSubtitles(text);
        setSubtitles(parsed);
      };
      reader.readAsText(file);
    }
  };

  const handleTimeUpdate = () => {
    if (!mediaRef.current) return;
    const time = mediaRef.current.currentTime;
    setCurrentTime(time);
    
    // Find active subtitle
    const currentIdx = subtitles.findIndex(s => time >= s.startTime && time <= s.endTime);
    if (currentIdx !== activeIndex) {
      setActiveIndex(currentIdx);
      if (currentIdx !== -1) {
        const element = document.getElementById(`sub-${currentIdx}`);
        if (element && listRef.current) {
          element.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
      }
    }
    
    // Intensive mode logic
    if (mode === 'intensive' && loopRange) {
      const endSub = subtitles[loopRange[1]];
      if (time >= endSub.endTime && !loopStateRef.current.isWaiting) {
        mediaRef.current.pause();
        loopStateRef.current.isWaiting = true;
        loopStateRef.current.count++;
        
        const isFinishedLooping = loopCount > 0 && loopStateRef.current.count >= loopCount;
        
        if (isFinishedLooping && !autoAdvance) {
          // Stop completely
          return;
        }

        if (isFinishedLooping && autoAdvance) {
          const nextIdx = loopRange[1] + 1;
          if (nextIdx >= subtitles.length) return; // Reached end
          loopStateRef.current.pendingAdvance = true;
        }
        
        // Calculate wait time
        let waitMs = 0;
        if (intervalType === 'seconds') waitMs = intervalValue * 1000;
        else if (intervalType === 'multiplier') {
          const duration = endSub.endTime - subtitles[loopRange[0]].startTime;
          waitMs = duration * intervalValue * 1000;
        } else if (intervalType === 'infinite') {
          waitMs = -1;
        }
        
        if (waitMs >= 0) {
          loopStateRef.current.timeoutId = setTimeout(() => {
            if (mediaRef.current) {
              if (loopStateRef.current.pendingAdvance) {
                const nextIdx = loopRange[1] + 1;
                setLoopRange([nextIdx, nextIdx]);
                loopStateRef.current.count = 0;
                loopStateRef.current.pendingAdvance = false;
                mediaRef.current.currentTime = subtitles[nextIdx].startTime;
              } else {
                mediaRef.current.currentTime = subtitles[loopRange[0]].startTime;
              }
              mediaRef.current.play();
            }
            loopStateRef.current.isWaiting = false;
          }, waitMs);
        }
      }
    }
  };

  const handleSubtitleClick = (index: number) => {
    if (!mediaRef.current) return;
    
    if (mode === 'intensive') {
      setLoopRange([index, index]);
      mediaRef.current.currentTime = subtitles[index].startTime;
      if (loopStateRef.current.timeoutId) clearTimeout(loopStateRef.current.timeoutId);
      loopStateRef.current = { count: 0, isWaiting: false, timeoutId: null, pendingAdvance: false };
      mediaRef.current.play();
    } else {
      mediaRef.current.currentTime = subtitles[index].startTime;
      mediaRef.current.play();
    }
  };

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      
      if (e.code === 'Space') {
        e.preventDefault();
        if (mediaRef.current) {
          if (mode === 'intensive' && loopStateRef.current.isWaiting && intervalType === 'infinite') {
            loopStateRef.current.isWaiting = false;
            if (loopStateRef.current.pendingAdvance) {
              const nextIdx = loopRange![1] + 1;
              setLoopRange([nextIdx, nextIdx]);
              loopStateRef.current.count = 0;
              loopStateRef.current.pendingAdvance = false;
              mediaRef.current.currentTime = subtitles[nextIdx].startTime;
            } else {
              mediaRef.current.currentTime = subtitles[loopRange![0]].startTime;
            }
            mediaRef.current.play();
          } else if (mediaRef.current.paused) {
            mediaRef.current.play();
          } else {
            mediaRef.current.pause();
          }
        }
      } else if (e.code === 'ArrowLeft') {
        e.preventDefault();
        if (mode === 'intensive' && loopRange && loopRange[0] > 0) {
          const newIdx = loopRange[0] - 1;
          setLoopRange([newIdx, newIdx]);
          if (loopStateRef.current.timeoutId) clearTimeout(loopStateRef.current.timeoutId);
          loopStateRef.current = { count: 0, isWaiting: false, timeoutId: null, pendingAdvance: false };
          if (mediaRef.current) {
            mediaRef.current.currentTime = subtitles[newIdx].startTime;
            mediaRef.current.play();
          }
        }
      } else if (e.code === 'ArrowRight') {
        e.preventDefault();
        if (mode === 'intensive' && loopRange && loopRange[1] < subtitles.length - 1) {
          const newIdx = loopRange[1] + 1;
          setLoopRange([newIdx, newIdx]);
          if (loopStateRef.current.timeoutId) clearTimeout(loopStateRef.current.timeoutId);
          loopStateRef.current = { count: 0, isWaiting: false, timeoutId: null, pendingAdvance: false };
          if (mediaRef.current) {
            mediaRef.current.currentTime = subtitles[newIdx].startTime;
            mediaRef.current.play();
          }
        }
      }
    };
    
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [mode, loopRange, intervalType, subtitles]);

  return (
    <div className="flex h-screen bg-gray-50 text-gray-900 font-sans overflow-hidden">
      {/* Left Pane: Player & Controls */}
      <div className="w-1/2 flex flex-col border-r border-gray-200 bg-white h-full">
        {/* Media Player Area - Fixed at top */}
        <div className="aspect-video bg-black flex items-center justify-center relative shrink-0">
          {mediaUrl ? (
            mediaType === 'video' ? (
              <video
                ref={mediaRef as any}
                src={mediaUrl}
                className="w-full h-full object-contain"
                onTimeUpdate={handleTimeUpdate}
                onPlay={() => setIsPlaying(true)}
                onPause={() => setIsPlaying(false)}
                controls
              />
            ) : (
              <audio
                ref={mediaRef as any}
                src={mediaUrl}
                className="w-full"
                onTimeUpdate={handleTimeUpdate}
                onPlay={() => setIsPlaying(true)}
                onPause={() => setIsPlaying(false)}
                controls
              />
            )
          ) : (
            <div className="text-gray-400 flex flex-col items-center">
              <Upload className="w-12 h-12 mb-4 opacity-50" />
              <p>Upload Media File</p>
            </div>
          )}
        </div>
        
        {/* Controls Area - Scrollable */}
        <div className="p-6 flex-1 overflow-y-auto">
          <div className="flex items-center justify-between mb-6">
            <h2 className="text-xl font-semibold flex items-center gap-2">
              <Settings2 className="w-5 h-5" /> Settings & Controls
            </h2>
          </div>
          
          {/* File Uploads */}
          <div className="space-y-4 mb-8 bg-gray-50 p-4 rounded-xl border border-gray-100">
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Media File</label>
              <input type="file" accept="video/*,audio/*" onChange={handleMediaUpload} className="block w-full text-sm text-gray-500 file:mr-4 file:py-2 file:px-4 file:rounded-md file:border-0 file:text-sm file:font-semibold file:bg-white file:text-gray-700 file:border file:border-gray-200 hover:file:bg-gray-50 cursor-pointer" />
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Subtitle File (SRT/VTT)</label>
              <input type="file" accept=".srt,.vtt" onChange={handleSubtitleUpload} className="block w-full text-sm text-gray-500 file:mr-4 file:py-2 file:px-4 file:rounded-md file:border-0 file:text-sm file:font-semibold file:bg-white file:text-gray-700 file:border file:border-gray-200 hover:file:bg-gray-50 cursor-pointer" />
            </div>
          </div>
          
          {/* Playback Controls */}
          <div className="space-y-6">
            <div>
              <div className="flex justify-between mb-2">
                <label className="text-sm font-medium text-gray-700">Playback Speed</label>
                <span className="text-sm font-mono text-gray-500">{playbackRate.toFixed(1)}x</span>
              </div>
              <input type="range" min="0.5" max="2" step="0.1" value={playbackRate} onChange={e => {
                const rate = parseFloat(e.target.value);
                setPlaybackRate(rate);
                if (mediaRef.current) mediaRef.current.playbackRate = rate;
              }} className="w-full accent-blue-600" />
            </div>
            
            <div className="flex items-center justify-between pt-4 border-t border-gray-100">
              <label className="text-sm font-medium text-gray-700">Reading Mode</label>
              <div className="flex bg-gray-100 p-1 rounded-lg">
                <button onClick={() => setMode('reading')} className={cn("px-4 py-1.5 text-sm font-medium rounded-md transition-colors", mode === 'reading' ? "bg-white shadow-sm text-gray-900" : "text-gray-500 hover:text-gray-700")}>Reading</button>
                <button onClick={() => {
                  setMode('intensive');
                  if (activeIndex !== -1 && !loopRange) {
                    setLoopRange([activeIndex, activeIndex]);
                  } else if (!loopRange && subtitles.length > 0) {
                    setLoopRange([0, 0]);
                  }
                }} className={cn("px-4 py-1.5 text-sm font-medium rounded-md transition-colors", mode === 'intensive' ? "bg-white shadow-sm text-gray-900" : "text-gray-500 hover:text-gray-700")}>Intensive</button>
              </div>
            </div>
            
            {/* Intensive Settings */}
            {mode === 'intensive' && (
              <div className="bg-blue-50 p-5 rounded-xl space-y-5 border border-blue-100 shadow-sm">
                <h3 className="text-sm font-semibold text-blue-900 flex items-center gap-2">
                  <Repeat className="w-4 h-4" /> Intensive Mode Settings
                </h3>
                
                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-medium text-blue-800 mb-1">Loop Count (0 = Infinite)</label>
                    <input type="number" min="0" value={loopCount} onChange={e => setLoopCount(parseInt(e.target.value) || 0)} className="w-full px-3 py-2 border border-blue-200 rounded-md text-sm focus:ring-blue-500 focus:border-blue-500 bg-white" />
                  </div>
                  
                  <div>
                    <label className="block text-xs font-medium text-blue-800 mb-1">Interval Type</label>
                    <select value={intervalType} onChange={e => setIntervalType(e.target.value as IntervalType)} className="w-full px-3 py-2 border border-blue-200 rounded-md text-sm focus:ring-blue-500 focus:border-blue-500 bg-white">
                      <option value="none">No Delay</option>
                      <option value="infinite">Wait for Spacebar</option>
                      <option value="seconds">Fixed Seconds</option>
                      <option value="multiplier">Sentence Length Multiplier</option>
                    </select>
                  </div>
                </div>
                
                {(intervalType === 'seconds' || intervalType === 'multiplier') && (
                  <div>
                    <label className="block text-xs font-medium text-blue-800 mb-1">
                      {intervalType === 'seconds' ? 'Seconds to Wait' : 'Multiplier (e.g. 1 = 1x length)'}
                    </label>
                    <input type="number" min="0.1" step="0.1" value={intervalValue} onChange={e => setIntervalValue(parseFloat(e.target.value) || 1)} className="w-full px-3 py-2 border border-blue-200 rounded-md text-sm focus:ring-blue-500 focus:border-blue-500 bg-white" />
                  </div>
                )}

                <div className="flex items-center pt-2">
                  <input type="checkbox" id="autoAdvance" checked={autoAdvance} onChange={e => setAutoAdvance(e.target.checked)} className="w-4 h-4 text-blue-600 rounded border-gray-300 focus:ring-blue-500" />
                  <label htmlFor="autoAdvance" className="ml-2 text-sm font-medium text-blue-900">Auto-advance to next sentence after loops</label>
                </div>
                
                <div className="text-xs text-blue-700 bg-blue-100/50 p-3 rounded-lg">
                  <ul className="list-disc list-inside space-y-1">
                    <li><strong>Click</strong> a subtitle to loop it.</li>
                    <li><strong>Left/Right arrows</strong> to navigate sentences.</li>
                  </ul>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
      
      {/* Right Pane: Subtitles */}
      <div className="w-1/2 flex flex-col bg-white h-full">
        <div className="p-4 border-b border-gray-200 flex justify-between items-center bg-white z-10 shadow-sm shrink-0">
          <h2 className="text-lg font-semibold">Subtitles</h2>
          <button onClick={() => setIsBlurred(!isBlurred)} className={cn("flex items-center gap-2 text-sm font-medium px-3 py-1.5 rounded-md transition-colors", isBlurred ? "bg-blue-50 text-blue-700" : "text-gray-600 hover:bg-gray-100 hover:text-gray-900")}>
            {isBlurred ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
            {isBlurred ? 'Unblur' : 'Blur'}
          </button>
        </div>
        
        <div ref={listRef} className="flex-1 overflow-y-auto p-6 space-y-2 relative">
          {subtitles.length === 0 ? (
            <div className="absolute inset-0 flex flex-col items-center justify-center text-gray-400">
              <Upload className="w-12 h-12 mb-4 opacity-20" />
              <p>Upload a subtitle file to see the transcript.</p>
            </div>
          ) : (
            subtitles.map((sub, index) => {
              const isActive = activeIndex === index;
              const isLoopTarget = mode === 'intensive' && loopRange && index >= loopRange[0] && index <= loopRange[1];
              
              return (
                <div
                  key={sub.id}
                  id={`sub-${index}`}
                  onClick={() => handleSubtitleClick(index)}
                  className={cn(
                    "p-4 rounded-xl cursor-pointer transition-all duration-200 group relative",
                    isActive ? "bg-blue-50 border border-blue-200 shadow-sm" : "hover:bg-gray-50 border border-transparent",
                    isLoopTarget && !isActive ? "bg-blue-50/30 border-blue-100 border-dashed" : ""
                  )}
                >
                  <div className="flex justify-between items-start mb-1">
                    <span className={cn("text-xs font-mono", isActive ? "text-blue-600 font-semibold" : "text-gray-400")}>
                      {formatTime(sub.startTime)} - {formatTime(sub.endTime)}
                    </span>
                    {isLoopTarget && (
                      <span className="text-[10px] uppercase tracking-wider font-bold text-blue-500 bg-blue-100 px-2 py-0.5 rounded-full">
                        Loop Target
                      </span>
                    )}
                  </div>
                  <p className={cn(
                    "text-lg leading-relaxed",
                    isActive ? "text-gray-900 font-medium" : "text-gray-700",
                    isBlurred && !isActive ? "blur-sm hover:blur-none transition-all duration-300" : ""
                  )}>
                    {sub.text}
                  </p>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
