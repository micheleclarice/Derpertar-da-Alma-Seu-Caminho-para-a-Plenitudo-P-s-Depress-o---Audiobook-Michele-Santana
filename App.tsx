import React, { useState, useEffect, useRef, useCallback } from 'react';
import { generateBookStructure, generateChapterContent, generateSpeech, generateImage } from './services/geminiService';
import { BookStructure, Chapter, AppState } from './types';
import { Button } from './components/Button';
import { AudioVisualizer } from './components/AudioVisualizer';
import { decodeBase64, decodeAudioData } from './utils/audioUtils';

type Tab = 'book' | 'hypnosis';

const App: React.FC = () => {
  const [appState, setAppState] = useState<AppState>(AppState.INITIAL);
  const [bookStructure, setBookStructure] = useState<BookStructure | null>(null);
  
  const [activeTab, setActiveTab] = useState<Tab>('book');
  const [activeChapterIndex, setActiveChapterIndex] = useState<number>(-1);
  
  const [isPlaying, setIsPlaying] = useState(false);
  const [isLoadingAudio, setIsLoadingAudio] = useState(false);
  const [isLoadingImage, setIsLoadingImage] = useState(false);
  const [progress, setProgress] = useState(0);

  // Audio Context Refs
  const audioContextRef = useRef<AudioContext | null>(null);
  const sourceNodeRef = useRef<AudioBufferSourceNode | null>(null);
  const startTimeRef = useRef<number>(0);
  const pauseTimeRef = useRef<number>(0);
  const animationFrameRef = useRef<number>(0);

  const initAudioContext = () => {
    if (!audioContextRef.current) {
      audioContextRef.current = new (window.AudioContext || (window as any).webkitAudioContext)({ sampleRate: 24000 });
    }
    if (audioContextRef.current.state === 'suspended') {
      audioContextRef.current.resume();
    }
  };

  const startJourney = async () => {
    try {
      setAppState(AppState.GENERATING_STRUCTURE);
      initAudioContext();
      const structure = await generateBookStructure();
      
      // Initialize items with correct types and loading states
      const hydratedChapters = structure.chapters.map(c => ({ ...c, isLoading: false, type: 'chapter' as const }));
      const hydratedHypnosis = structure.hypnosisSessions.map(c => ({ ...c, isLoading: false, type: 'hypnosis' as const }));
      
      setBookStructure({ 
          ...structure, 
          chapters: hydratedChapters,
          hypnosisSessions: hydratedHypnosis
      });
      setAppState(AppState.READY);
      
      // Automatically load first chapter of the book
      if (hydratedChapters.length > 0) {
        selectItem(0, 'book', { ...structure, chapters: hydratedChapters, hypnosisSessions: hydratedHypnosis });
      }
    } catch (e) {
      console.error(e);
      setAppState(AppState.ERROR);
    }
  };

  const stopAudio = () => {
    if (sourceNodeRef.current) {
      try {
        sourceNodeRef.current.stop();
        sourceNodeRef.current.disconnect();
      } catch (e) { }
      sourceNodeRef.current = null;
    }
    if (animationFrameRef.current) {
      cancelAnimationFrame(animationFrameRef.current);
    }
    setIsPlaying(false);
  };

  const playAudio = useCallback((buffer: AudioBuffer, offset: number = 0) => {
    if (!audioContextRef.current) return;

    stopAudio();

    const source = audioContextRef.current.createBufferSource();
    source.buffer = buffer;
    source.connect(audioContextRef.current.destination);
    
    source.start(0, offset);
    startTimeRef.current = audioContextRef.current.currentTime - offset;
    sourceNodeRef.current = source;
    setIsPlaying(true);

    source.onended = () => {
        if (audioContextRef.current && audioContextRef.current.currentTime - startTimeRef.current >= buffer.duration) {
             setIsPlaying(false);
             setProgress(0);
             pauseTimeRef.current = 0;
        }
    };

    const updateProgress = () => {
      if (!audioContextRef.current || !isPlaying) return;
      const elapsed = audioContextRef.current.currentTime - startTimeRef.current;
      const pct = Math.min((elapsed / buffer.duration) * 100, 100);
      setProgress(pct);
      
      if (pct < 100) {
        animationFrameRef.current = requestAnimationFrame(updateProgress);
      }
    };
    updateProgress();
  }, [isPlaying]);

  const togglePlay = () => {
    const currentList = activeTab === 'book' ? bookStructure?.chapters : bookStructure?.hypnosisSessions;
    if (!currentList || activeChapterIndex === -1) return;
    const item = currentList[activeChapterIndex];

    if (isPlaying) {
      if (audioContextRef.current) {
        pauseTimeRef.current = audioContextRef.current.currentTime - startTimeRef.current;
      }
      stopAudio();
    } else {
      if (item.audioBuffer) {
        playAudio(item.audioBuffer, pauseTimeRef.current);
      }
    }
  };

  const generateItemResources = async (index: number, tab: Tab, currentStructure: BookStructure) => {
    const listName = tab === 'book' ? 'chapters' : 'hypnosisSessions';
    const item = currentStructure[listName][index];
    
    // 1. Text Generation
    let textContent = item.content;
    if (!textContent) {
        updateItemState(index, tab, { isLoading: true });
        textContent = await generateChapterContent(item.title, currentStructure.title, tab === 'hypnosis');
        updateItemState(index, tab, { content: textContent });
    }

    // 2. Parallel Generation: Audio & Image
    const promises = [];

    // Image
    if (!item.image) {
        setIsLoadingImage(true);
        promises.push(
            generateImage(item.title, item.description)
                .then(imgBase64 => {
                    if (imgBase64) updateItemState(index, tab, { image: imgBase64 });
                    setIsLoadingImage(false);
                })
        );
    }

    // Audio
    if (!item.audioBuffer && textContent) {
        setIsLoadingAudio(true);
        // Use a softer voice for hypnosis if available, or just slower pace in text
        const voice = tab === 'hypnosis' ? 'Fenrir' : 'Kore'; 
        promises.push(
            generateSpeech(textContent, voice)
                .then(async (base64Audio) => {
                    if (base64Audio && audioContextRef.current) {
                        const audioData = decodeBase64(base64Audio);
                        const audioBuffer = await decodeAudioData(audioData, audioContextRef.current);
                        updateItemState(index, tab, { audioBuffer });
                    }
                    setIsLoadingAudio(false);
                })
        );
    }

    await Promise.all(promises);
    updateItemState(index, tab, { isLoading: false });
  };

  const updateItemState = (index: number, tab: Tab, updates: Partial<Chapter>) => {
    setBookStructure(prev => {
        if (!prev) return null;
        const listName = tab === 'book' ? 'chapters' : 'hypnosisSessions';
        const newList = [...prev[listName]];
        newList[index] = { ...newList[index], ...updates };
        return { ...prev, [listName]: newList };
    });
  };

  const selectItem = async (index: number, tab: Tab, structureOverride?: BookStructure) => {
    const struct = structureOverride || bookStructure;
    if (!struct) return;

    // Switch tab if needed
    if (tab !== activeTab) setActiveTab(tab);

    stopAudio();
    pauseTimeRef.current = 0;
    setProgress(0);
    
    setActiveChapterIndex(index);
    await generateItemResources(index, tab, struct);
  };

  if (appState === AppState.INITIAL) {
    return (
      <div className="min-h-screen bg-gradient-to-br from-teal-900 via-teal-800 to-slate-900 flex items-center justify-center p-6 text-white">
        <div className="max-w-xl w-full text-center space-y-8 animate-fade-in">
          <div className="space-y-6">
            <h1 className="text-6xl font-serif tracking-tight text-transparent bg-clip-text bg-gradient-to-r from-teal-200 to-white">
              Caminho da Serenidade
            </h1>
            <p className="text-xl text-teal-100 font-light leading-relaxed opacity-90">
              Uma jornada profunda de 15 capítulos para superar a depressão, 
              acompanhada de sessões diárias de auto-hipnose para um sono reparador.
            </p>
          </div>
          
          <div className="bg-white/10 backdrop-blur-lg p-8 rounded-3xl border border-white/20 shadow-2xl">
            <h3 className="text-lg font-semibold text-teal-200 mb-6 uppercase tracking-widest text-xs">O seu programa inclui</h3>
            <div className="grid grid-cols-2 gap-4 mb-8">
                <div className="bg-white/5 p-4 rounded-xl border border-white/10">
                    <div className="text-3xl mb-2">📖</div>
                    <div className="font-bold text-white">15 Capítulos</div>
                    <div className="text-xs text-teal-200">Profundidade & Cura</div>
                </div>
                <div className="bg-white/5 p-4 rounded-xl border border-white/10">
                    <div className="text-3xl mb-2">🌙</div>
                    <div className="font-bold text-white">7 Hipnoses</div>
                    <div className="text-xs text-teal-200">Sono & Subconsciente</div>
                </div>
            </div>
            <Button onClick={startJourney} className="w-full text-lg bg-teal-500 hover:bg-teal-400 text-white shadow-teal-500/50 border-none">
              Iniciar Transformação
            </Button>
          </div>
        </div>
      </div>
    );
  }

  if (appState === AppState.GENERATING_STRUCTURE) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center bg-slate-50 gap-8">
        <div className="relative">
             <div className="animate-spin rounded-full h-24 w-24 border-t-4 border-b-4 border-teal-600"></div>
             <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 text-2xl">✨</div>
        </div>
        <div className="text-center space-y-2">
            <h2 className="text-2xl font-serif text-slate-800">Desenhando sua jornada...</h2>
            <p className="text-slate-500">Criando capítulos e sessões de hipnose exclusivas.</p>
        </div>
      </div>
    );
  }

  const activeList = activeTab === 'book' ? bookStructure?.chapters : bookStructure?.hypnosisSessions;
  const activeItem = activeList ? activeList[activeChapterIndex] : null;

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col md:flex-row overflow-hidden font-sans">
      
      {/* Sidebar */}
      <aside className="w-full md:w-96 bg-white border-r border-slate-200 flex flex-col h-[35vh] md:h-screen z-20 shadow-xl">
        <div className="p-6 bg-gradient-to-r from-slate-50 to-white">
            <h2 className="font-serif text-xl text-teal-900 font-bold leading-tight line-clamp-2">{bookStructure?.title}</h2>
        </div>
        
        {/* Tabs */}
        <div className="flex border-b border-slate-200">
            <button 
                onClick={() => setActiveTab('book')}
                className={`flex-1 py-3 text-sm font-semibold uppercase tracking-wider transition-colors ${activeTab === 'book' ? 'text-teal-600 border-b-2 border-teal-600 bg-teal-50/50' : 'text-slate-400 hover:text-slate-600'}`}
            >
                Jornada (15)
            </button>
            <button 
                onClick={() => setActiveTab('hypnosis')}
                className={`flex-1 py-3 text-sm font-semibold uppercase tracking-wider transition-colors ${activeTab === 'hypnosis' ? 'text-indigo-600 border-b-2 border-indigo-600 bg-indigo-50/50' : 'text-slate-400 hover:text-slate-600'}`}
            >
                Hipnose (7)
            </button>
        </div>

        <div className="overflow-y-auto flex-1 p-2 space-y-1 bg-slate-50/50">
            {activeList?.map((item, idx) => (
                <button
                    key={item.id}
                    onClick={() => selectItem(idx, activeTab)}
                    className={`w-full text-left p-3 rounded-xl transition-all duration-200 border group ${
                        activeChapterIndex === idx 
                        ? (activeTab === 'book' ? 'bg-white border-teal-200 shadow-md ring-1 ring-teal-100' : 'bg-white border-indigo-200 shadow-md ring-1 ring-indigo-100')
                        : 'bg-transparent border-transparent hover:bg-white hover:shadow-sm text-slate-500'
                    }`}
                >
                    <div className="flex items-start gap-3">
                        <div className={`flex items-center justify-center w-6 h-6 rounded-full text-xs font-bold shrink-0 mt-0.5 ${
                             activeChapterIndex === idx 
                             ? (activeTab === 'book' ? 'bg-teal-100 text-teal-700' : 'bg-indigo-100 text-indigo-700')
                             : 'bg-slate-200 text-slate-500 group-hover:bg-slate-300'
                        }`}>
                            {idx + 1}
                        </div>
                        <div className="flex-1 min-w-0">
                             <h3 className={`font-medium text-sm leading-snug truncate ${activeChapterIndex === idx ? 'text-slate-900' : 'text-slate-600'}`}>
                                {item.title}
                            </h3>
                            <p className="text-xs text-slate-400 truncate mt-0.5">{item.description}</p>
                        </div>
                        {item.audioBuffer && (
                            <div className="w-2 h-2 rounded-full bg-green-400 shrink-0 mt-2"></div>
                        )}
                    </div>
                </button>
            ))}
        </div>
      </aside>

      {/* Main Content */}
      <main className="flex-1 flex flex-col h-[65vh] md:h-screen relative bg-slate-50">
        
        {/* Hero / Image Section */}
        <div className="relative h-48 md:h-64 w-full bg-slate-200 overflow-hidden shrink-0 group">
            {activeItem?.image ? (
                <img 
                    src={`data:image/jpeg;base64,${activeItem.image}`} 
                    alt={activeItem.title} 
                    className="w-full h-full object-cover animate-fade-in"
                />
            ) : (
                <div className="w-full h-full flex flex-col items-center justify-center bg-slate-100 text-slate-300">
                    {isLoadingImage ? (
                        <div className="flex flex-col items-center animate-pulse">
                            <span className="text-2xl mb-2">🎨</span>
                            <span className="text-xs uppercase font-bold tracking-widest">Gerando Arte...</span>
                        </div>
                    ) : (
                        <div className="flex flex-col items-center gap-2">
                             <span className="text-4xl opacity-20">❖</span>
                             <button 
                                onClick={(e) => {
                                    e.stopPropagation();
                                    if (bookStructure && activeChapterIndex !== -1) {
                                        generateItemResources(activeChapterIndex, activeTab, bookStructure);
                                    }
                                }}
                                className="text-xs text-slate-400 hover:text-teal-600 underline cursor-pointer transition-colors"
                             >
                                Tentar gerar imagem novamente
                             </button>
                        </div>
                    )}
                </div>
            )}
            
            {/* Gradient Overlay */}
            <div className="absolute inset-0 bg-gradient-to-t from-slate-900/80 via-transparent to-transparent flex flex-col justify-end p-6 pointer-events-none">
                <span className={`text-xs font-bold uppercase tracking-widest mb-2 ${activeTab === 'book' ? 'text-teal-300' : 'text-indigo-300'}`}>
                    {activeTab === 'book' ? `Capítulo ${activeChapterIndex + 1}` : 'Sessão de Hipnose'}
                </span>
                <h2 className="text-2xl md:text-3xl font-serif text-white font-medium shadow-black drop-shadow-lg">
                    {activeItem?.title}
                </h2>
            </div>
        </div>

        {/* Player Bar */}
        <div className="bg-white border-b border-slate-200 px-6 py-4 flex flex-col sm:flex-row items-center gap-4 shadow-sm z-10">
            {isLoadingAudio ? (
                <div className="flex-1 flex items-center gap-3 text-slate-500 animate-pulse w-full">
                     <div className="h-2 flex-1 bg-slate-200 rounded-full"></div>
                     <span className="text-xs font-semibold uppercase">Gerando Voz...</span>
                </div>
            ) : (
                <div className="flex-1 w-full flex items-center gap-4">
                     <Button 
                        onClick={togglePlay}
                        disabled={!activeItem?.audioBuffer}
                        className={`w-12 h-12 rounded-full !p-0 flex items-center justify-center shrink-0 transition-transform hover:scale-105 ${
                            activeTab === 'book' ? 'bg-teal-600 hover:bg-teal-700' : 'bg-indigo-600 hover:bg-indigo-700'
                        }`}
                    >
                        {isPlaying ? (
                            <svg className="w-5 h-5 text-white" fill="currentColor" viewBox="0 0 24 24"><path d="M6 4h4v16H6V4zm8 0h4v16h-4V4z"/></svg>
                        ) : (
                            <svg className="w-5 h-5 ml-1 text-white" fill="currentColor" viewBox="0 0 24 24"><path d="M8 5v14l11-7z"/></svg>
                        )}
                    </Button>
                    <div className="flex-1 flex flex-col justify-center gap-1">
                        <div className="h-1.5 w-full bg-slate-200 rounded-full overflow-hidden">
                             <div 
                                className={`h-full transition-all duration-100 ease-linear ${activeTab === 'book' ? 'bg-teal-500' : 'bg-indigo-500'}`}
                                style={{ width: `${progress}%` }}
                            />
                        </div>
                        <div className="flex justify-between text-[10px] text-slate-400 font-medium uppercase tracking-wider">
                            <span>{isPlaying ? 'Ouvindo' : 'Pausado'}</span>
                            <span>{activeItem?.audioBuffer ? `${Math.floor(activeItem.audioBuffer.duration / 60)}:${Math.floor(activeItem.audioBuffer.duration % 60).toString().padStart(2, '0')}` : '--:--'}</span>
                        </div>
                    </div>
                </div>
            )}
        </div>

        {/* Text Content */}
        <div className="flex-1 overflow-y-auto p-6 md:p-12 scroll-smooth bg-slate-50">
            <div className="max-w-2xl mx-auto pb-20">
                {activeItem?.isLoading && !activeItem.content ? (
                    <div className="space-y-6 animate-pulse opacity-50">
                        <div className="h-4 bg-slate-300 rounded w-3/4"></div>
                        <div className="h-4 bg-slate-300 rounded w-full"></div>
                        <div className="h-4 bg-slate-300 rounded w-full"></div>
                        <div className="h-4 bg-slate-300 rounded w-5/6"></div>
                    </div>
                ) : (
                    <div className={`prose prose-lg ${activeTab === 'book' ? 'prose-headings:text-teal-900 prose-p:text-slate-700' : 'prose-headings:text-indigo-900 prose-p:text-slate-700'} prose-p:leading-8 prose-p:font-light font-serif`}>
                        {activeItem?.description && (
                            <div className={`p-6 mb-10 rounded-xl border ${
                                activeTab === 'book' 
                                ? 'bg-teal-50 border-teal-100 text-teal-800' 
                                : 'bg-indigo-50 border-indigo-100 text-indigo-800'
                            } italic text-sm md:text-base leading-relaxed`}>
                                {activeItem.description}
                            </div>
                        )}
                        
                        {activeItem?.content?.split('\n').map((paragraph, i) => (
                            paragraph.trim() && <p key={i} className="mb-6">{paragraph}</p>
                        ))}

                        {activeItem?.content && (
                            <div className="mt-16 pt-8 border-t border-slate-200 flex flex-col items-center text-center">
                                <h4 className="text-sm font-bold uppercase tracking-widest text-slate-400 mb-6">Visualização de Áudio</h4>
                                <AudioVisualizer isPlaying={isPlaying} />
                            </div>
                        )}
                    </div>
                )}
            </div>
        </div>
      </main>
    </div>
  );
};

export default App;