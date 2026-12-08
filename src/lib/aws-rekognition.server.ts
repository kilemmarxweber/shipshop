import { RekognitionClient } from "@aws-sdk/client-rekognition";

/** Clés AWS présentes : sinon aucun appel Rekognition (modération, vision, suggestions). */
export function hasAwsCredentials() {
  return Boolean(
    process.env.AWS_ACCESS_KEY_ID?.trim() &&
      process.env.AWS_SECRET_ACCESS_KEY?.trim(),
  );
}

let rekognition: RekognitionClient | null = null;

/** Client Rekognition partagé (une seule instance par process). */
export function getRekognition() {
  rekognition ??= new RekognitionClient({
    region: process.env.AWS_REGION?.trim() || "eu-west-1",
  });
  return rekognition;
}
