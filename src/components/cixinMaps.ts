import type { MapId } from "./cixinData";
import alImg from "../assets/maps/al.png";
import bxImg from "../assets/maps/bx.png";
import csImg from "../assets/maps/cs.png";
import csjwImg from "../assets/maps/csjw.png";
import dhwImg from "../assets/maps/dhw.png";
import gjImg from "../assets/maps/gj.png";
import hgsImg from "../assets/maps/hgs.png";
import jnywImg from "../assets/maps/jnyw.png";
import jwImg from "../assets/maps/jw.png";
import jyImg from "../assets/maps/jy.png";
import xlImg from "../assets/maps/xl.png";
import zzImg from "../assets/maps/zz.png";

export const MAP_IMAGES: Record<MapId, string> = {
  cs: csImg,
  csjw: csjwImg,
  xl: xlImg,
  bx: bxImg,
  zz: zzImg,
  al: alImg,
  hgs: hgsImg,
  dhw: dhwImg,
  gj: gjImg,
  jw: jwImg,
  jnyw: jnywImg,
  jy: jyImg,
};
