/** @module @category UI */
import React, { useEffect, useMemo, useState } from 'react';
import GeoPattern from 'geopattern';
import { SkeletonIcon } from '@carbon/react';
import { getCoreTranslation } from '@openmrs/esm-translations';
import { usePatientPhoto } from './usePatientPhoto';
import { sameOriginPhotoUrl } from './photo-url';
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
 * A component which displays the patient photo https://zeroheight.com/23a080e38/p/6663f3-patient-header. If there is no photo, it will display a generated avatar. The default size is 56px.
 */
export function PatientPhoto({ patientUuid, patientName, alt }: PatientPhotoProps) {
  const { data: photo, isLoading } = usePatientPhoto(patientUuid);
  const [validImageSrc, setValidImageSrc] = useState<string | null>(null);
  const [isValidating, setIsValidating] = useState(false);
  const pattern = useMemo(() => GeoPattern.generate(patientUuid), [patientUuid]);
  // Null for a link that must not be loaded, which is then treated like having no photo.
  const photoUrl = sameOriginPhotoUrl(photo?.imageSrc);

  useEffect(() => {
    if (photoUrl) {
      setIsValidating(true);
      let cancelled = false;
      const img = new Image();
      img.onload = () => {
        if (!cancelled) {
          setValidImageSrc(photoUrl);
          setIsValidating(false);
        }
      };
      img.onerror = () => {
        if (!cancelled) {
          setValidImageSrc(null);
          setIsValidating(false);
        }
      };
      img.src = photoUrl;

      return () => {
        cancelled = true;
      };
    } else {
      setValidImageSrc(null);
      setIsValidating(false);
    }
  }, [photoUrl]);

  const altText = useMemo(() => {
    if (alt) {
      return alt;
    }

    return photoUrl && validImageSrc
      ? getCoreTranslation('patientPhotoAlt', 'Profile photo of {{patientName}}', { patientName })
      : getCoreTranslation('patientAvatarAlt', 'Avatar for {{patientName}}', { patientName });
  }, [alt, photoUrl, validImageSrc, patientName]);

  if (isLoading || isValidating) {
    return <SkeletonIcon className={styles.skeleton} data-testid="skeleton-icon" />;
  }

  if (photoUrl && !validImageSrc) {
    return (
      <PlaceholderIcon
        aria-label={getCoreTranslation('patientPhotoPlaceholder', 'Photo placeholder for {{patientName}}', {
          patientName,
        })}
      />
    );
  }

  if (photoUrl && validImageSrc) {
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
