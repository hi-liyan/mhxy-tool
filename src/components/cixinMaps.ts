import type { MapId } from "./cixinData";
import alImg from "./maps/al.png";
import bxImg from "./maps/bx.png";
import csImg from "./maps/cs.png";
import csjwImg from "./maps/csjw.png";
import dhwImg from "./maps/dhw.png";
import gjImg from "./maps/gj.png";
import hgsImg from "./maps/hgs.png";
import jnywImg from "./maps/jnyw.png";
import jwImg from "./maps/jw.png";
import jyImg from "./maps/jy.png";
import xlImg from "./maps/xl.png";
import zzImg from "./maps/zz.png";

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
