import { useEffect, useState } from 'react';
import { Pencil, Plus, Trash2, UserRoundCheck, Users } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Switch } from '@/components/ui/Controls';
import { Dialog } from '@/components/ui/Dialog';
import { useToast } from '@/components/ui/Toast';
import { ConfirmDialog } from '@/components/feedback/ConfirmDialog';
import { ProfileAvatar } from '@/components/profiles/ProfileSwitcher';
import {
  DEFAULT_PROFILE_ID,
  PROFILE_COLORS,
  PROFILE_COLOR_HEX,
  PROFILE_COLOR_LABELS,
  PROFILE_CITY_MAX,
  PROFILE_NAME_MAX,
  type ProfileColorKey,
  type UserProfile,
} from '@/models';
import { useProfiles } from '@/profiles/ProfilesContext';
import { cn } from '@/utils/cn';
import { SettingsBlock } from '../usePreferenceActions';
interface FormState {
  name: string;
  color: ProfileColorKey;
  city: string;
  useDeviceLocation: boolean;
}
const EMPTY_FORM: FormState = { name: '', color: 'olive', city: '', useDeviceLocation: false };
function formFor(profile: UserProfile): FormState {
  return {
    name: profile.name,
    color: profile.color,
    city: profile.city ?? '',
    useDeviceLocation: Boolean(profile.useDeviceLocation),
  };
}
/** Sección de Ajustes para los usuarios (perfiles locales) del dispositivo. */
export function UsuariosSection() {
  const { profiles, activeProfile, isLoaded, switchProfile, createProfile, updateProfile, deleteProfile } = useProfiles();
  const { toast } = useToast();
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<UserProfile | null>(null);
  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<'save' | 'delete' | 'switch' | null>(null);
  const [toDelete, setToDelete] = useState<UserProfile | null>(null);
  useEffect(() => {
    if (!formOpen) {
      setEditing(null);
      setForm(EMPTY_FORM);
      setError(null);
    }
  }, [formOpen]);
  const openCreate = () => {
    setEditing(null);
    setForm({ ...EMPTY_FORM, color: PROFILE_COLORS[profiles.length % PROFILE_COLORS.length] });
    setError(null);
    setFormOpen(true);
  };
  const openEdit = (profile: UserProfile) => {
    setEditing(profile);
    setForm(formFor(profile));
    setError(null);
    setFormOpen(true);
  };
  const handleSave = async () => {
    const name = form.name.trim();
    if (!name) {
      setError('Escribe un nombre para el usuario.');
      return;
    }
    if (busy) return;
    setBusy('save');
    try {
      const input = {
        name,
        color: form.color,
        city: form.city.trim(),
        useDeviceLocation: form.useDeviceLocation,
      };
      if (editing) {
        await updateProfile(editing.id, input);
        toast('Usuario actualizado.');
      } else {
        await createProfile(input);
        toast(`Usuario «${name}» creado.`);
      }
      setFormOpen(false);
    } catch (err) {
      const message = err instanceof Error ? err.message : '';
      setError(message && message.includes('nombre') ? 'Escribe un nombre para el usuario.' : 'No se pudo guardar el usuario.');
    } finally {
      setBusy(null);
    }
  };
  const handleSwitch = async (profile: UserProfile) => {
    if (busy || profile.id === activeProfile.id) return;
    setBusy('switch');
    try {
      await switchProfile(profile.id);
      toast(`Ahora lee ${profile.name}.`);
    } catch {
      toast('No se pudo cambiar de usuario.', { tone: 'error' });
    } finally {
      setBusy(null);
    }
  };
  const handleDelete = async () => {
    const target = toDelete;
    if (!target || busy) return;
    setBusy('delete');
    try {
      await deleteProfile(target.id);
      toast(`Usuario «${target.name}» borrado.`);
      setToDelete(null);
    } catch (err) {
      const message = err instanceof Error ? err.message : '';
      toast(message || 'No se pudo borrar el usuario.', { tone: 'error' });
    } finally {
      setBusy(null);
    }
  };
  const cityHint = form.useDeviceLocation
    ? 'El tiempo del saludo usará la ubicación de este dispositivo cuando el navegador lo permita.'
    : form.city.trim()
      ? `El tiempo del saludo se buscará en «${form.city.trim()}» (Open-Meteo, gratuito y sin cuenta).`
      : 'Sin ciudad no se muestra el tiempo en el saludo; solo el saludo y la cita.';
  return (
    <>
      <SettingsBlock
        title="Usuarios del dispositivo"
        description="Cada usuario tiene su propio progreso de lectura, diario, anotaciones, citas y valoraciones. Los libros y las colecciones se comparten entre todos y nada sale de este dispositivo."
      >
        {isLoaded ? (
          <ul className="profiles-list" data-testid="profiles-list">
            {profiles.map((profile) => {
              const isActive = profile.id === activeProfile.id;
              const isDefault = profile.id === DEFAULT_PROFILE_ID;
              return (
                <li
                  key={profile.id}
                  className={cn('profile-row', isActive && 'is-active')}
                  data-testid="profile-row"
                  data-profile-id={profile.id}
                  data-profile-name={profile.name}
                >
                  <ProfileAvatar profile={profile} large />
                  <div className="profile-row__body">
                    <p className="profile-row__name">
                      {profile.name}
                      {isActive && (
                        <span className="profile-row__tag" data-testid="profile-active-tag">
                          Perfil activo
                        </span>
                      )}
                      {isDefault && <span className="profile-row__tag">Por defecto</span>}
                    </p>
                    <p className="profile-row__meta">
                      {profile.useDeviceLocation
                        ? 'Ubicación del dispositivo'
                        : profile.city
                          ? profile.city
                          : 'Sin ciudad para el tiempo'}
                    </p>
                  </div>
                  <div className="profile-row__actions">
                    <button
                      type="button"
                      disabled={isActive || busy !== null}
                      onClick={() => void handleSwitch(profile)}
                      aria-label={`Cambiar a ${profile.name}`}
                    >
                      <UserRoundCheck size={15} aria-hidden="true" />
                      <span className="profile-row__action-label">{isActive ? 'Activo' : 'Cambiar'}</span>
                    </button>
                    <button type="button" onClick={() => openEdit(profile)} aria-label={`Editar ${profile.name}`}>
                      <Pencil size={15} aria-hidden="true" />
                      <span className="profile-row__action-label">Editar</span>
                    </button>
                    <button
                      type="button"
                      className="is-danger"
                      disabled={isDefault || busy !== null}
                      title={isDefault ? 'El usuario por defecto no se puede borrar' : undefined}
                      onClick={() => setToDelete(profile)}
                      aria-label={`Borrar ${profile.name}`}
                    >
                      <Trash2 size={15} aria-hidden="true" />
                      <span className="profile-row__action-label">Borrar</span>
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="settings-inline-status">Cargando usuarios…</p>
        )}
        <div className="settings-actions">
          <Button variant="primary" icon={<Plus size={16} />} onClick={openCreate}>
            Añadir usuario
          </Button>
        </div>
        <p className="settings-hint">
          Para cambiar de usuario sin entrar en Ajustes, usa el avatar de la cabecera.
        </p>
      </SettingsBlock>
      <Dialog
        open={formOpen}
        onClose={() => {
          if (!busy) setFormOpen(false);
        }}
        title={editing ? 'Editar usuario' : 'Nuevo usuario'}
        description={
          editing
            ? 'Cambia el nombre, el color o la ciudad que se usa para el tiempo del saludo.'
            : 'El nombre aparece en el saludo de la portada. La ciudad y la ubicación solo se usan para consultar el tiempo.'
        }
        icon={<Users size={20} />}
        size="sm"
        footer={
          <>
            <Button onClick={() => setFormOpen(false)} disabled={busy === 'save'}>
              Cancelar
            </Button>
            <Button variant="primary" onClick={() => void handleSave()} loading={busy === 'save'}>
              {editing ? 'Guardar cambios' : 'Crear usuario'}
            </Button>
          </>
        }
      >
        <form
          className="profile-form"
          data-testid="profile-form"
          onSubmit={(event) => {
            event.preventDefault();
            void handleSave();
          }}
        >
          <div className="field">
            <label className="field__label" htmlFor="profile-name">
              Nombre
            </label>
            <input
              id="profile-name"
              className="input"
              type="text"
              autoComplete="off"
              maxLength={PROFILE_NAME_MAX}
              placeholder="Por ejemplo, Ana"
              value={form.name}
              onChange={(event) => {
                setForm((prev) => ({ ...prev, name: event.target.value }));
                if (error) setError(null);
              }}
            />
            {error && (
              <p className="field__error" role="alert">
                {error}
              </p>
            )}
          </div>
          <div className="field">
            <span className="field__label" id="profile-color-label">
              Color
            </span>
            <div className="profile-form__colors" role="radiogroup" aria-labelledby="profile-color-label">
              {PROFILE_COLORS.map((color) => (
                <button
                  key={color}
                  type="button"
                  role="radio"
                  aria-checked={form.color === color}
                  aria-label={`Color ${PROFILE_COLOR_LABELS[color]}`}
                  title={PROFILE_COLOR_LABELS[color]}
                  className={cn('profile-color', form.color === color && 'is-selected')}
                  style={{ background: PROFILE_COLOR_HEX[color] }}
                  onClick={() => setForm((prev) => ({ ...prev, color }))}
                />
              ))}
            </div>
          </div>
          <div className="field">
            <label className="field__label" htmlFor="profile-city">
              Ciudad para el tiempo <span className="field__optional">Opcional</span>
            </label>
            <input
              id="profile-city"
              className="input"
              type="text"
              autoComplete="off"
              maxLength={PROFILE_CITY_MAX}
              placeholder="Por ejemplo, Madrid"
              value={form.city}
              disabled={form.useDeviceLocation}
              onChange={(event) => setForm((prev) => ({ ...prev, city: event.target.value }))}
            />
            <p className="settings-hint">{cityHint}</p>
          </div>
          <Switch
            label="Usar la ubicación del dispositivo"
            description="Si el navegador da permiso, el tiempo se calcula con dónde estás en lugar de la ciudad. Puedes denegarlo y seguir usando la ciudad."
            checked={form.useDeviceLocation}
            onChange={(next) => setForm((prev) => ({ ...prev, useDeviceLocation: next }))}
          />
          <button type="submit" hidden aria-hidden="true" tabIndex={-1} />
        </form>
      </Dialog>
      <ConfirmDialog
        open={Boolean(toDelete)}
        title={toDelete ? `¿Borrar a ${toDelete.name}?` : '¿Borrar el usuario?'}
        description={
          <p>
            Se borrarán su progreso de lectura, su diario, sus anotaciones, sus citas y sus valoraciones. Los libros y las colecciones
            se quedan. Esta acción no se puede deshacer.
          </p>
        }
        confirmLabel="Borrar usuario"
        busy={busy === 'delete'}
        onConfirm={() => void handleDelete()}
        onClose={() => {
          if (!busy) setToDelete(null);
        }}
      />
    </>
  );
}
