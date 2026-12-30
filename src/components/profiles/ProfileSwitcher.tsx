import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Check, Users } from 'lucide-react';
import { PROFILE_COLOR_HEX, type UserProfile } from '@/models';
import { useProfiles } from '@/profiles/ProfilesContext';
import { useToast } from '@/components/ui/Toast';
import { ROUTES } from '@/navigation/routes';
import { cn } from '@/utils/cn';
/** Inicial del nombre para el avatar circular del perfil. */
export function profileInitial(profile: Pick<UserProfile, 'name'>): string {
  const trimmed = profile.name.trim();
  return trimmed ? trimmed.charAt(0).toLocaleUpperCase('es') : '?';
}
export function ProfileAvatar({
  profile,
  large = false,
}: {
  profile: Pick<UserProfile, 'name' | 'color'>;
  large?: boolean;
}) {
  return (
    <span
      className={cn('profile-avatar', large && 'profile-avatar--lg')}
      style={{ background: PROFILE_COLOR_HEX[profile.color] }}
      aria-hidden="true"
    >
      {profileInitial(profile)}
    </span>
  );
}
/**
 * Selector del perfil activo en la cabecera: cambia de usuario sin salir de
 * la pantalla y enlaza con la gestión de usuarios en Ajustes.
 */
export function ProfileSwitcher({ className }: { className?: string }) {
  const { profiles, activeProfile, switchProfile } = useProfiles();
  const { toast } = useToast();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const handlePointer = (event: MouseEvent | TouchEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', handlePointer);
    document.addEventListener('touchstart', handlePointer);
    document.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handlePointer);
      document.removeEventListener('touchstart', handlePointer);
      document.removeEventListener('keydown', handleKey);
    };
  }, [open]);
  const handleSwitch = async (profile: UserProfile) => {
    if (busy || profile.id === activeProfile.id) {
      setOpen(false);
      return;
    }
    setBusy(true);
    try {
      await switchProfile(profile.id);
      toast(`Ahora lee ${profile.name}.`);
      setOpen(false);
    } catch {
      toast('No se pudo cambiar de usuario.', { tone: 'error' });
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className={cn('profile-switcher', className)} ref={rootRef} data-testid="profile-switcher">
      <button
        type="button"
        className="profile-switcher__button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`Usuario activo: ${activeProfile.name}. Cambiar de usuario`}
        title={activeProfile.name}
        onClick={() => setOpen((value) => !value)}
      >
        <ProfileAvatar profile={activeProfile} />
        <span className="profile-switcher__name">{activeProfile.name}</span>
      </button>
      {open && (
        <div className="profile-switcher__menu" role="menu" aria-label="Cambiar de usuario">
          <p className="profile-switcher__label">Usuarios</p>
          {profiles.map((profile) => {
            const isActive = profile.id === activeProfile.id;
            return (
              <button
                key={profile.id}
                type="button"
                role="menuitemradio"
                aria-checked={isActive}
                className={cn('profile-switcher__item', isActive && 'is-active')}
                disabled={busy}
                onClick={() => void handleSwitch(profile)}
              >
                <ProfileAvatar profile={profile} />
                <span className="profile-switcher__item-text">
                  <span>{profile.name}</span>
                  {profile.city && <span className="profile-switcher__item-city">{profile.city}</span>}
                </span>
                {isActive && <Check size={16} aria-hidden="true" />}
              </button>
            );
          })}
          <Link
            to={ROUTES.settingsSection('usuarios')}
            className="profile-switcher__manage"
            onClick={() => setOpen(false)}
          >
            <Users size={16} aria-hidden="true" />
            Gestionar usuarios
          </Link>
        </div>
      )}
    </div>
  );
}
