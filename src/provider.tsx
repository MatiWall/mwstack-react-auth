import React, {useState, useEffect, useRef, useCallback, createContext, useContext} from "react";
import {useNavigate, useLocation} from 'react-router-dom';

function parseJwt (token: string) {
    var base64Url = token.split('.')[1];
    var base64 = base64Url.replace(/-/g, '+').replace(/_/g, '/');
    var jsonPayload = decodeURIComponent(window.atob(base64).split('').map(function(c) {
        return '%' + ('00' + c.charCodeAt(0).toString(16)).slice(-2);
    }).join(''));

    return JSON.parse(jsonPayload);
}

    const checkAuthentication = (token: string) => {
        if (token) {
            const decodedToken = parseJwt(token);

            const timestampMillis = Date.now();
            const timestampSeconds = Math.floor(timestampMillis / 1000);
            return (decodedToken.exp>=timestampSeconds)
        }

        return false
    }

function storeToken(token: string){
    localStorage.setItem(TOKEN_KEY, token);
}

function retrieveToken(){
    return localStorage.getItem(TOKEN_KEY);
}

type User = {
    username: string,
    exp: number
}

type AuthContextType = {
  user: User | null;
  logoutUser: () => void;
  loginUser: (token: string) => boolean;
  isAuthenticated: boolean;
  getToken: () => string | null;
  /**
   * Swaps the stored token for a new one at the auth service (needs the `refreshUrl` prop). Resolves to the new
   * token, or null when the session has ended (sign in again) or the service could not be reached. Calls made at
   * the same time share one request.
   */
  refreshToken: () => Promise<string | null>;
}

// Refresh this long before the token expires, so requests never meet an expired token while the app is open.
const REFRESH_BEFORE_SECONDS = 10 * 60;
const CHECK_EVERY_MS = 60 * 1000;

const secondsLeft = (token: string | null): number | null => {
    if (!token) return null;
    try {
        return parseJwt(token).exp - Math.floor(Date.now() / 1000);
    } catch {
        return null;
    }
};

const TOKEN_KEY = "FITTRACKER_TOKEN";
const TOKEN_KEY_FROM_AUTH_SERVICE = "token"
const LOGIN_ENDPOINT = '/'

const AuthContext = createContext<AuthContextType |undefined>(undefined);

export default AuthContext;

type AuthProviderProps = {
    children: React.ReactNode;
    /** The auth service's POST /user/token/refresh. Without it the login simply ends when the token expires. */
    refreshUrl?: string;
}

const AuthProvider: React.FC<AuthProviderProps> = ({children, refreshUrl}) => {

    const [isAuthenticated, setIsAuthenticated] = useState<boolean>(false);
    const [user, setUser] = useState<User | null>(null);

    useEffect(() => {
    const token = retrieveToken();
    if (token) {
        loginUser(token);
    }
}, []);


    let history = useNavigate();

    let logoutUser = () => {
        localStorage.removeItem(TOKEN_KEY);
        setIsAuthenticated(false);
        setUser(null);
        history(LOGIN_ENDPOINT);
    };

    let loginUser = (token: string) => {
        
        try {
            const authenticated = checkAuthentication(token);

            setIsAuthenticated(authenticated);
            setUser(parseJwt(token));
            return true;
        } catch {
            setIsAuthenticated(false);
            setUser(null);
        }

        return false;

    }

    const getToken = () => {
        return retrieveToken();
    }

    const pending = useRef<Promise<string | null> | null>(null);

    const refreshToken = useCallback((): Promise<string | null> => {
        const token = retrieveToken();
        if (!refreshUrl || !token) return Promise.resolve(null);
        if (pending.current) return pending.current;
        pending.current = (async () => {
            try {
                const response = await fetch(refreshUrl, { method: "POST", headers: { Authorization: `Bearer ${token}` } });
                if (!response.ok) return null;
                const fresh: string | undefined = (await response.json())?.access_token;
                if (!fresh) return null;
                // Signed out or in again meanwhile (maybe in another tab): keep that, do not overwrite it.
                if (retrieveToken() !== token) return retrieveToken();
                storeToken(fresh);
                loginUser(fresh);
                return fresh;
            } catch {
                return null; // offline or the service is down: keep the token and try again later
            } finally {
                pending.current = null;
            }
        })();
        return pending.current;
    }, [refreshUrl]);

    // Keep the token fresh while the app is open, and catch up when a phone wakes up or gets signal back.
    useEffect(() => {
        if (!refreshUrl) return;
        const check = () => {
            const left = secondsLeft(retrieveToken());
            if (left !== null && left < REFRESH_BEFORE_SECONDS) void refreshToken();
        };
        const onVisible = () => document.visibilityState === "visible" && check();
        check();
        const timer = window.setInterval(check, CHECK_EVERY_MS);
        document.addEventListener("visibilitychange", onVisible);
        window.addEventListener("online", check);
        return () => {
            window.clearInterval(timer);
            document.removeEventListener("visibilitychange", onVisible);
            window.removeEventListener("online", check);
        };
    }, [refreshUrl, refreshToken]);

    const contextData = {
        logoutUser,
        loginUser,
        isAuthenticated,
        user,
        getToken,
        refreshToken,
    }

    return <AuthContext.Provider value={contextData}>{children}</AuthContext.Provider>
    
}

const useAuthContext = (): AuthContextType => {

    const context = useContext(AuthContext);

    if (context === undefined) {
        throw Error('AuthContext has to be used within an auth AuthProviderContext')
    }
    return context
}

/*
 * Login state: proof that a login was started from this browser. Without it, a crafted link carrying someone else's
 * token (…#token=<attacker's token>) would quietly sign the victim into the attacker's account, and everything they
 * then entered would go there.
 *
 * The value rides inside redirect_url (the auth service only checks its origin and keeps the query), and is kept in
 * localStorage rather than sessionStorage so a password-reset link opened in a new tab of the same browser still works.
 */
const STATE_KEY = "mwstack.auth_state";
const STATE_PARAM = "auth_state";

const pendingState = (): string => {
    let state = localStorage.getItem(STATE_KEY);
    if (!state) {
        const bytes = crypto.getRandomValues(new Uint8Array(16));
        state = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
        localStorage.setItem(STATE_KEY, state);
    }
    return state;
};

/**
 * The URL of an auth service page (login, signup, forgot or reset password) that comes back to `returnTo` signed in.
 * Always use this to leave for the auth service: AuthHandler refuses a token that does not carry the login state.
 */
const authPageUrl = (authPage: string, returnTo: string = window.location.href): string => {
    const back = new URL(returnTo);
    back.hash = "";
    back.searchParams.set(STATE_PARAM, pendingState());
    const page = new URL(authPage);
    page.searchParams.set("redirect_url", back.toString());
    return page.toString();
};

const AuthHandler = () => {
  const navigate = useNavigate();
  const location = useLocation();

    const {loginUser} = useAuthContext();

  useEffect(() => {
    // In the fragment, which browsers do not send to servers, so the token stays out of their logs.
    const params = new URLSearchParams(location.hash.slice(1));
    const token = params.get(TOKEN_KEY_FROM_AUTH_SERVICE);
    if (!token) return;

    const search = new URLSearchParams(location.search);
    const state = search.get(STATE_PARAM);
    const expected = localStorage.getItem(STATE_KEY);
    if (state && expected && state === expected) {
        localStorage.removeItem(STATE_KEY);
        storeToken(token);
        loginUser(token);
    } else {
        console.warn("Ignored a sign-in link that was not started from this browser.");
    }

    // Clean the URL: no token, no state.
    search.delete(STATE_PARAM);
    const query = search.toString();
    const cleanUrl = location.pathname + (query ? `?${query}` : "");
    window.history.replaceState(null, '', cleanUrl);
    navigate(cleanUrl, { replace: true });
  }, [location, navigate]);

  return null; // This component just runs the effect
}

export { AuthProvider, AuthHandler, useAuthContext, authPageUrl };