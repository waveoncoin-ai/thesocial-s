"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Circle, Eye, EyeOff, History, KeyRound, LogOut, ShieldCheck } from "lucide-react";
import { useId, useState } from "react";
import { api, ApiError, type SuperSecurityStatus } from "@/lib/api";
import { toast } from "./liquid-glass/glass-toast";
import { Pending, Problem } from "./shared";
import { Button } from "./ui/button";

const indiaDateTime = new Intl.DateTimeFormat("en-IN", {
  timeZone: "Asia/Kolkata",
  day: "numeric",
  month: "short",
  year: "numeric",
  hour: "numeric",
  minute: "2-digit",
});

const eventLabels: Record<string, string> = {
  super_password_changed: "Password changed",
  super_sessions_revoked: "Other sessions signed out",
  super_env_synced: "Credentials synced from server env",
};

const minPasswordLength = 8;

function securityErrorMessage(error: Error) {
  return error instanceof ApiError && error.status === 404
    ? "The running backend does not have the Super Admin security endpoints. Restart it with the latest code."
    : error.message;
}

function PasswordField({
  label,
  value,
  onChange,
  autoComplete,
  minLength,
  disabled,
}: {
  label: string;
  value: string;
  onChange: (next: string) => void;
  autoComplete: "current-password" | "new-password";
  minLength?: number;
  disabled?: boolean;
}) {
  const [visible, setVisible] = useState(false);
  const inputId = useId();
  return (
    <div className="form-field">
      <label htmlFor={inputId}>{label}</label>
      <div className="password-input-wrap">
        <input
          id={inputId}
          type={visible ? "text" : "password"}
          value={value}
          onChange={event => onChange(event.target.value)}
          autoComplete={autoComplete}
          autoCapitalize="none"
          spellCheck={false}
          minLength={minLength}
          maxLength={128}
          required
          disabled={disabled}
        />
        <button
          type="button"
          className="password-toggle"
          aria-label={visible ? `Hide ${label.toLowerCase()}` : `Show ${label.toLowerCase()}`}
          aria-pressed={visible}
          onClick={() => setVisible(open => !open)}
          disabled={disabled}
        >
          {visible ? <EyeOff size={17} aria-hidden="true" /> : <Eye size={17} aria-hidden="true" />}
        </button>
      </div>
    </div>
  );
}

function evaluatePassword(password: string, current: string, confirm: string, email?: string | null) {
  const trimmed = password.trim();
  const hasControl = /[\u0000-\u001f\u007f]/.test(password);
  const folded = password.toLowerCase();
  const addr = (email ?? "").trim().toLowerCase();
  const localPart = addr.split("@")[0] ?? "";
  const containsEmail = Boolean(
    password && ((addr && folded.includes(addr)) || (localPart.length >= 4 && folded.includes(localPart))),
  );
  const containsCommon = Boolean(password && ["password", "qwerty", "123456"].some(word => folded.includes(word)));

  const checks = [
    {
      id: "length",
      label: `${minPasswordLength}–128 characters with no leading or trailing spaces`,
      met: password.length >= minPasswordLength && password.length <= 128 && password === trimmed && !hasControl,
    },
    { id: "upper", label: "At least one uppercase letter (A–Z)", met: /[A-Z]/.test(password) },
    { id: "lower", label: "At least one lowercase letter (a–z)", met: /[a-z]/.test(password) },
    { id: "digit", label: "At least one number (0–9)", met: /[0-9]/.test(password) },
    { id: "symbol", label: "At least one special character (!@#$…)", met: /[^A-Za-z0-9\s]/.test(password) },
    { id: "unique", label: "At least 5 unique characters", met: new Set(password).size >= 5 },
    {
      id: "no-email-common",
      label: "Avoid your email and common words",
      met: password.length > 0 && !containsEmail && !containsCommon,
    },
    {
      id: "different",
      label: "Different from current password",
      met: password.length > 0 && current.length > 0 && password.toLowerCase() !== current.toLowerCase(),
    },
    {
      id: "match",
      label: "New passwords match",
      met: password.length > 0 && password === confirm,
    },
  ];
  const strengthScore = checks.slice(0, 7).filter(rule => rule.met).length;
  const allValid = checks.every(rule => rule.met);
  return { checks, strengthScore, allValid };
}

export function SuperAdminSecurity({ email, requiredChange = false }: { email?: string | null; requiredChange?: boolean }) {
  const client = useQueryClient();
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [validationError, setValidationError] = useState("");

  const statusQuery = useQuery({
    queryKey: ["super-security"],
    queryFn: () => api<SuperSecurityStatus>("/auth/super-security"),
  });

  const updatePassword = useMutation({
    gcTime: 0,
    mutationFn: (payload: { current_password: string; new_password: string; confirm_password: string }) =>
      api<{ ok: boolean; revoked_other_sessions: number }>("/auth/super-password", "PUT", payload),
    onSuccess: async result => {
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      setValidationError("");
      toast.success(
        result.revoked_other_sessions > 0
          ? `Password updated and ${result.revoked_other_sessions} other session(s) signed out.`
          : "Super Admin password updated.",
      );
      await Promise.all([
        client.invalidateQueries({ queryKey: ["user"] }),
        client.invalidateQueries({ queryKey: ["super-security"] }),
      ]);
    },
  });

  const revokeOthers = useMutation({
    mutationFn: () => api<{ ok: boolean; revoked_other_sessions: number }>("/auth/super-sessions/revoke-others", "POST"),
    onSuccess: async result => {
      toast.success(
        result.revoked_other_sessions > 0
          ? `Signed out ${result.revoked_other_sessions} other session(s).`
          : "Current session token rotated; no other sessions were active.",
      );
      await client.invalidateQueries({ queryKey: ["super-security"] });
    },
  });

  const activeEmail = statusQuery.data?.email ?? email ?? null;
  const evaluation = evaluatePassword(newPassword, currentPassword, confirmPassword, activeEmail);
  const strengthLevel =
    newPassword.length === 0
      ? "Enter a strong password"
      : evaluation.strengthScore >= 7
        ? "Strong"
        : evaluation.strengthScore >= 5
          ? "Fair"
          : "Weak";
  const strengthBars = Math.min(4, Math.ceil((evaluation.strengthScore / 7) * 4));

  return (
    <div className="stack">
      <section className="surface stack">
        <div className="section-heading">
          <h2><KeyRound size={18} aria-hidden="true" /> {requiredChange ? "Update Super Admin password" : "Change Super Admin password"}</h2>
        </div>
        <p className="subtle">
          Protected with Argon2id hashing, brute-force rate limiting, session rotation, and automatic sign-out of all other signed-in devices.
        </p>

        <form
          className="stack"
          onSubmit={event => {
            event.preventDefault();
            if (updatePassword.isPending) return;
            const unmet = evaluation.checks.find(rule => !rule.met);
            if (unmet) {
              setValidationError(unmet.label);
              updatePassword.reset();
              return;
            }
            setValidationError("");
            updatePassword.mutate({
              current_password: currentPassword,
              new_password: newPassword,
              confirm_password: confirmPassword,
            });
          }}
        >
          <fieldset className="stack security-fieldset" disabled={updatePassword.isPending}>
            <PasswordField
              label="Current password"
              value={currentPassword}
              onChange={value => {
                setCurrentPassword(value);
                if (validationError) setValidationError("");
              }}
              autoComplete="current-password"
              disabled={updatePassword.isPending}
            />
            <PasswordField
              label="New password"
              value={newPassword}
              onChange={value => {
                setNewPassword(value);
                if (validationError) setValidationError("");
              }}
              autoComplete="new-password"
              minLength={minPasswordLength}
              disabled={updatePassword.isPending}
            />
            <div className="security-meter-wrap" aria-live="polite">
              <div className="security-meter-head">
                <span>Password strength</span>
                <strong>{strengthLevel}</strong>
              </div>
              <div className="security-meter" data-level={newPassword ? strengthLevel.toLowerCase() : "empty"} aria-hidden="true">
                {[1, 2, 3, 4].map(index => (
                  <span key={index} className={index <= strengthBars ? "filled" : ""} />
                ))}
              </div>
            </div>
            <ul className="security-checklist" aria-label="Password requirements">
              {evaluation.checks.map(rule => (
                <li key={rule.id} className={rule.met ? "met" : ""}>
                  {rule.met ? <Check size={14} aria-hidden="true" /> : <Circle size={12} aria-hidden="true" />}
                  <span>{rule.label}</span>
                </li>
              ))}
            </ul>
            <PasswordField
              label="Confirm new password"
              value={confirmPassword}
              onChange={value => {
                setConfirmPassword(value);
                if (validationError) setValidationError("");
              }}
              autoComplete="new-password"
              minLength={minPasswordLength}
              disabled={updatePassword.isPending}
            />
          </fieldset>

          {validationError && <Problem message={validationError} />}
          {updatePassword.error && <Problem message={securityErrorMessage(updatePassword.error)} />}
          {updatePassword.isSuccess && (
            <p role="status" className="toast">
              Password updated cleanly. Your current session was refreshed and all other sessions were signed out.
            </p>
          )}
          <Button type="submit" disabled={updatePassword.isPending || !currentPassword || !evaluation.allValid}>
            {updatePassword.isPending ? "Updating password…" : "Update password"}
          </Button>
        </form>
      </section>

      {!requiredChange && (
        <section className="surface stack">
          <div className="section-heading">
            <h2><ShieldCheck size={18} aria-hidden="true" /> Session &amp; account security</h2>
          </div>
          {statusQuery.isPending ? (
            <Pending label="Loading security status…" />
          ) : statusQuery.error ? (
            <Problem message={securityErrorMessage(statusQuery.error)} retry={() => statusQuery.refetch()} />
          ) : (
            <>
              <dl className="shop-settings-details">
                <div>
                  <dt>Admin login ID</dt>
                  <dd>{statusQuery.data.email ?? "Configured"}</dd>
                </div>
                <div>
                  <dt>Active sessions</dt>
                  <dd>{statusQuery.data.active_sessions}</dd>
                </div>
                <div>
                  <dt>Last password change</dt>
                  <dd>
                    {statusQuery.data.last_password_change_at
                      ? indiaDateTime.format(new Date(statusQuery.data.last_password_change_at))
                      : "Initial setup"}
                  </dd>
                </div>
              </dl>
              <div className="secondary-actions">
                <Button
                  type="button"
                  variant="outline"
                  disabled={revokeOthers.isPending}
                  onClick={() => revokeOthers.mutate()}
                >
                  <LogOut size={15} aria-hidden="true" />
                  {revokeOthers.isPending
                    ? "Signing out other devices…"
                    : statusQuery.data.active_sessions > 1
                      ? `Sign out other devices (${statusQuery.data.active_sessions - 1})`
                      : "Rotate current session"}
                </Button>
              </div>
              {revokeOthers.error && <Problem message={securityErrorMessage(revokeOthers.error)} />}

              <div className="stack">
                <h3 className="security-activity-heading"><History size={15} aria-hidden="true" /> Recent security activity</h3>
                {statusQuery.data.recent_events.length === 0 ? (
                  <p className="subtle">No recorded password or session events yet.</p>
                ) : (
                  <ul className="security-activity">
                    {statusQuery.data.recent_events.map(event => (
                      <li key={event.id}>
                        <strong>{eventLabels[event.action] ?? event.action}</strong>
                        <time dateTime={event.created_at}>{indiaDateTime.format(new Date(event.created_at))}</time>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </>
          )}
        </section>
      )}
    </div>
  );
}
