export interface Chapter {
  id: number;
  title: string;
  description: string;
  content?: string; // Filled after generation
  audioBuffer?: AudioBuffer; // Filled after TTS
  image?: string; // Base64 image
  isLoading: boolean;
  type?: 'chapter' | 'hypnosis';
}

export interface BookStructure {
  title: string;
  chapters: Chapter[];
  hypnosisSessions: Chapter[];
}

export enum AppState {
  INITIAL = 'INITIAL',
  GENERATING_STRUCTURE = 'GENERATING_STRUCTURE',
  READY = 'READY',
  ERROR = 'ERROR'
}

export enum VoiceName {
  Kore = 'Kore',
  Puck = 'Puck',
  Fenrir = 'Fenrir',
  Zephyr = 'Zephyr'
}