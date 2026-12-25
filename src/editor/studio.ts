import { Composer, type Footage } from "./compose";
import { Developer, type Picture } from "./develop";
import { isNeutral, type Project, type Segment } from "./project";

export interface Taken { picture: Picture; width: number; height: number; stamp: number; segment: Segment }

export class Studio {
  readonly composer = new Composer();
  private developers: [Developer | null, Developer | null] = [null, null];

  prime(taken: Taken) {
    const developer = (this.developers[0] ??= new Developer());
    developer.load(taken.picture, taken.width, taken.height, taken.segment.path, taken.stamp, taken.segment.speed, true);
  }

  isPrimed = (segment: Segment, stamp: number) => this.developers[0]?.isPrimed(segment.path, stamp) ?? false;

  develop(taken: Taken, project: Project, layer: 0 | 1, targetWidth: number, time: number): Footage {
    const { picture, width, height, stamp, segment } = taken;
    const blur = layer === 0 && !segment.freeze ? segment.motionBlur : 0;
    if (blur === 0 && isNeutral(segment.look)) return { picture, width, height };
    const developer = (this.developers[layer] ??= new Developer());
    developer.load(picture, width, height, segment.path, stamp, segment.speed, blur > 0);
    const result = developer.develop(segment.look, { strength: blur, samples: project.blurSamples, sharpHud: project.sharpHud }, targetWidth, time);
    return result ? { picture: result, width: result.width, height: result.height } : { picture, width, height };
  }

  dispose() {
    this.developers.forEach((developer) => developer?.dispose());
    this.developers = [null, null];
  }
}
