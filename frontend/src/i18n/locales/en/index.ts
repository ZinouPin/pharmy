import { common } from "./common";
import { brand } from "./brand";
import { nav } from "./nav";
import { landing } from "./landing";
import { auth } from "./auth";
import { errors } from "./errors";
import { maintenance } from "./maintenance";
import { pending } from "./pending";
import { notifications } from "./notifications";
import { profile } from "./profile";
import { onboarding } from "./onboarding";
import { pwa } from "./pwa";
import { status } from "./status";
import { roles } from "./roles";
import { requestType } from "./requestType";
import { admin } from "./admin";
import { pharmacist } from "./pharmacist";
import { patient } from "./patient";
import { legal } from "./legal";
import { exchange } from "./exchange";
import { openServices } from "./openServices";

export const dictionary = {
  common,
  brand,
  nav,
  landing,
  auth,
  errors,
  maintenance,
  pending,
  notifications,
  profile,
  onboarding,
  pwa,
  status,
  roles,
  requestType,
  admin,
  pharmacist,
  patient,
  exchange,
  legal,
  openServices,
} as const;
