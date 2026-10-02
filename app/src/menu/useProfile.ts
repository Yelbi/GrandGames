import { useCallback, useEffect, useState } from 'react';
import { exchangeGoogleCredential } from '../net/leaderboard';

/**
 * Player identity shared across GrandGames and the games it launches.
 *
 * The name is the single source of truth for the whole suite: it is mirrored
 * to `buscaminas.name` so the existing Buscaminas screens (leaderboard, online
 * rooms) keep working unchanged. An optional Google profile adds an avatar and
 * a stable account id, but is never required — guests play with just a name.
 */

const NAME_KEY = 'grandgames.name';
const PROFILE_KEY = 'grandgames.profile';
const SESSION_KEY = 'grandgames.session';
const BUSCAMINAS_NAME_KEY = 'buscaminas.name';

export interface GoogleProfile {
  name: string;
  email: string;
  picture: string;
  sub: string;
}

export interface Profile {
  /** Raw editable name — bind this to the text input (may be blank mid-edit). */
  name: string;
  /** Name guaranteed non-empty (falls back to "Jugador") — use for display. */
  displayName: string;
  /** Google account, or null when playing as a guest. */
  google: GoogleProfile | null;
  signedIn: boolean;
  /**
   * Server session backing the Google sign-in (the server verified the
   * account). Sent with scores so the name stays reserved to this account.
   * Null for guests, or while the server couldn't be reached.
   */
  session: string | null;
  setName: (value: string) => void;
  /** Sign in with the decoded profile; the credential is verified by the server. */
  setGoogle: (profile: GoogleProfile, credential?: string) => void;
  signOut: () => void;
}

function readGoogle(): GoogleProfile | null {
  try {
    const raw = localStorage.getItem(PROFILE_KEY);
    return raw ? (JSON.parse(raw) as GoogleProfile) : null;
  } catch {
    return null;
  }
}

function readName(google: GoogleProfile | null): string {
  try {
    const stored = localStorage.getItem(NAME_KEY) || localStorage.getItem(BUSCAMINAS_NAME_KEY);
    return (stored || (google && google.name) || 'Jugador').trim() || 'Jugador';
  } catch {
    return (google && google.name) || 'Jugador';
  }
}

function persistName(value: string): void {
  try {
    localStorage.setItem(NAME_KEY, value);
    localStorage.setItem(BUSCAMINAS_NAME_KEY, value);
  } catch {
    /* ignore */
  }
}

function readSession(): string | null {
  try {
    return localStorage.getItem(SESSION_KEY);
  } catch {
    return null;
  }
}

function writeSession(session: string | null): void {
  try {
    if (session) localStorage.setItem(SESSION_KEY, session);
    else localStorage.removeItem(SESSION_KEY);
  } catch {
    /* ignore */
  }
}

/** Same cap the server applies to names (a Google full name can be longer). */
const MAX_NAME = 20;

export function useProfile(): Profile {
  const [google, setGoogleState] = useState<GoogleProfile | null>(readGoogle);
  const [name, setNameState] = useState<string>(() => readName(readGoogle()));
  // Only meaningful while signed in with Google.
  const [session, setSession] = useState<string | null>(() => (readGoogle() ? readSession() : null));

  // Keep the display name mirrored to both keys whenever it changes.
  useEffect(() => {
    persistName(name.trim() || 'Jugador');
  }, [name]);

  const setName = useCallback((value: string) => {
    setNameState(value);
  }, []);

  const setGoogle = useCallback((profile: GoogleProfile, credential?: string) => {
    try {
      localStorage.setItem(PROFILE_KEY, JSON.stringify(profile));
    } catch {
      /* ignore */
    }
    setGoogleState(profile);
    setNameState((profile.name || 'Jugador').slice(0, MAX_NAME));
    writeSession(null);
    setSession(null);
    // The decoded profile is only for display: the server verifies the token
    // itself and returns the session that actually protects the name.
    if (credential) {
      void exchangeGoogleCredential(credential).then((s) => {
        writeSession(s);
        setSession(s);
      });
    }
  }, []);

  const signOut = useCallback(() => {
    try {
      localStorage.removeItem(PROFILE_KEY);
    } catch {
      /* ignore */
    }
    writeSession(null);
    setSession(null);
    setGoogleState(null);
  }, []);

  return {
    name,
    displayName: name.trim() || 'Jugador',
    google,
    signedIn: !!google,
    session: google ? session : null,
    setName,
    setGoogle,
    signOut,
  };
}
