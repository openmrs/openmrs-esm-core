/** @module @category UI */
import React, { useEffect, useMemo, useState } from 'react';
import GeoPattern from 'geopattern';
import { SkeletonIcon } from '@carbon/react';
import { toApiOrigin } from '@openmrs/esm-api';
import { getCoreTranslation } from '@openmrs/esm-translations';
import { usePatientPhoto } from './usePatientPhoto';
import PlaceholderIcon from './placeholder-icon.component';
import styles from './patient-photo.module.scss';

export interface PatientPhotoProps {
  patientName: string;
  patientUuid: string;
  alt?: string;
}

function getInitials(name: string, maxInitials = 3): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, maxInitials)
    .map((part) => part[0])
    .join('');
}

/**
 * Resolves a stored patient photo link to a normalized same-origin path (preserving query params).
 * Rewrites OpenMRS backend links (such as internal hosts behind a reverse proxy) onto the local origin
 * via `toApiOrigin`, while rejecting protocol-relative (`//`), backslash-prefixed, unrelated cross-origin,
 * non-http(s), and malformed URLs so crafted attachments cannot trigger off-origin requests through `img.src`.
 */
function resolveSameOriginImageSrc(rawSrc: string): string | null {
  const trimmed = rawSrc.trim();
  if (!trimmed || trimmed.startsWith('//') || trimmed.startsWith('\\\\') || trimmed.startsWith('/\\')) {
    return null;
  }

  let base: URL;
  try {
    base = new URL(window.location.origin);
  } catch {
    return null;
  }

  if (base.protocol !== 'http:' && base.protocol !== 'https:') {
    return null;
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed, base);
  } catch {
    return null;
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return null;
  }

  if (parsed.origin !== base.origin) {
    try {
      parsed = new URL(toApiOrigin(parsed.href, base.origin), base);
    } catch {
      return null;
    }
  }

  if (parsed.origin !== base.origin) {
    return null;
  }

  if (parsed.pathname.startsWith('//') || parsed.pathname.startsWith('/\\')) {
    return null;
  }

  return `${parsed.pathname}${parsed.search}`;
}

/**
 * A component which displays the patient photo https://zeroheight.com/23a080e38/p/6663f3-patient-header. If there is no photo, it will display a generated avatar. The default size is 56px.
 */
export function PatientPhoto({ patientUuid, patientName, alt }: PatientPhotoProps) {
  const { data: photo, isLoading } = usePatientPhoto(patientUuid);
  const [validImageSrc, setValidImageSrc] = useState<string | null>(null);
  const [isValidating, setIsValidating] = useState(false);
  const pattern = useMemo(() => GeoPattern.generate(patientUuid), [patientUuid]);

  useEffect(() => {
    const imageSrc = photo?.imageSrc ? resolveSameOriginImageSrc(photo.imageSrc) : null;

    if (imageSrc) {
      setIsValidating(true);
      let cancelled = false;
      const img = new Image();
      img.onload = () => {
        if (!cancelled) {
          setValidImageSrc(imageSrc);
          setIsValidating(false);
        }
      };
      img.onerror = () => {
        if (!cancelled) {
          setValidImageSrc(null);
          setIsValidating(false);
        }
      };
      img.src = imageSrc;

      return () => {
        cancelled = true;
      };
    } else {
      setValidImageSrc(null);
      setIsValidating(false);
    }
  }, [photo?.imageSrc]);

  const altText = useMemo(() => {
    if (alt) {
      return alt;
    }

    return validImageSrc
      ? getCoreTranslation('patientPhotoAlt', 'Profile photo of {{patientName}}', { patientName })
      : getCoreTranslation('patientAvatarAlt', 'Avatar for {{patientName}}', { patientName });
  }, [alt, validImageSrc, patientName]);

  if (isLoading || isValidating) {
    return <SkeletonIcon className={styles.skeleton} data-testid="skeleton-icon" />;
  }

  if (photo?.imageSrc && !validImageSrc) {
    return (
      <PlaceholderIcon
        aria-label={getCoreTranslation('patientPhotoPlaceholder', 'Photo placeholder for {{patientName}}', {
          patientName,
        })}
      />
    );
  }

  if (validImageSrc) {
    return (
      <div aria-label={altText}>
        <img className={styles.avatar} src={validImageSrc} alt={altText} title={patientName} />
      </div>
    );
  }

  return (
    <div aria-label={altText}>
      <div
        className={styles.avatar}
        title={patientName}
        style={{
          backgroundImage: pattern.toDataUrl(),
          backgroundRepeat: 'no-repeat',
          backgroundSize: 'cover',
        }}
      >
        <span className={styles.initials}>{getInitials(patientName)}</span>
      </div>
    </div>
  );
}
