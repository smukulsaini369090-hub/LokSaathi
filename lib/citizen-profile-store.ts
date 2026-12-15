"use client";

import { useState, useEffect, useCallback } from "react";
import {
  USER_PROFILE_STORAGE_KEY,
  PROFILE_UPDATED_EVENT,
  getStoredUserProfile,
  saveStoredUserProfile,
  clearStoredUserProfile,
  mergeUserProfileData,
} from "@/lib/storage";
import { validateProfilePayload } from "@/lib/security";
import {
  isFieldKnownInProfile,
  type CitizenProfile,
} from "@/lib/citizen-profile-shared";

export {
  USER_PROFILE_STORAGE_KEY,
  PROFILE_UPDATED_EVENT,
  mergeUserProfileData,
  isFieldKnownInProfile,
  type CitizenProfile,
};

/**
 * Safely reads the versioned, sanitized citizen profile from browser storage.
 */
export function getCitizenProfile(): CitizenProfile {
  return getStoredUserProfile();
}

/**
 * Deeply merges verified citizen facts into localStorage and broadcasts real-time updates
 * across AI Sahayak, /schemes Catalog, and /schemes/[id] EligibilityChecker.
 */
export function saveCitizenProfile(patch: CitizenProfile): CitizenProfile {
  if (typeof window === "undefined") {
    return validateProfilePayload(patch);
  }
  saveStoredUserProfile(patch);
  return getStoredUserProfile();
}

/**
 * Clears all stored citizen demographic & scheme-verification answers cleanly (DPDP Act 2023).
 */
export function clearCitizenProfile(): void {
  clearStoredUserProfile();
}

/**
 * Subscribes a listener to live profile updates in the current tab or across browser tabs.
 */
export function subscribeCitizenProfile(
  listener: (profile: CitizenProfile) => void
): () => void {
  if (typeof window === "undefined") return () => {};

  const handleCustom = (e: Event) => {
    const customEvent = e as CustomEvent<CitizenProfile>;
    if (customEvent.detail && typeof customEvent.detail === "object") {
      listener(validateProfilePayload(customEvent.detail));
    } else {
      listener(getStoredUserProfile());
    }
  };

  const handleStorage = (e: StorageEvent) => {
    if (e.key === USER_PROFILE_STORAGE_KEY || e.key === null) {
      listener(getStoredUserProfile());
    }
  };

  window.addEventListener(PROFILE_UPDATED_EVENT, handleCustom);
  window.addEventListener("storage", handleStorage);
  return () => {
    window.removeEventListener(PROFILE_UPDATED_EVENT, handleCustom);
    window.removeEventListener("storage", handleStorage);
  };
}

/**
 * Hydration-safe React hook that mirrors SSR initial state on first pass (no React #418),
 * hydrates from localStorage on mount, and live-syncs updates across every component.
 */
export function useCitizenProfile(initialProfile?: CitizenProfile) {
  const [profile, setProfile] = useState<CitizenProfile>(() => {
    return initialProfile && Object.keys(initialProfile).length > 0
      ? validateProfilePayload(initialProfile)
      : {};
  });

  useEffect(() => {
    if (!initialProfile || Object.keys(initialProfile).length === 0) {
      const stored = getStoredUserProfile();
      if (Object.keys(stored).length > 0) {
        setProfile(stored);
      }
    }
    return subscribeCitizenProfile((next) => {
      setProfile(next);
    });
  }, [initialProfile]);

  const updateProfile = useCallback((patch: CitizenProfile): CitizenProfile => {
    const updated = saveCitizenProfile(patch);
    setProfile(updated);
    return updated;
  }, []);

  const resetProfile = useCallback(() => {
    clearCitizenProfile();
    setProfile({});
  }, []);

  return { profile, updateProfile, resetProfile };
}
