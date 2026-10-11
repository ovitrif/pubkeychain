import React from 'react'
import { Composition } from 'remotion'
import { HERO_FPS, HERO_FRAMES, HERO_H, HERO_W, Hero } from './Hero'
import { LAUNCH_FRAMES, Launch } from './Launch'
import { WALK_FRAMES, Walkthrough } from './Walkthrough'
import { FPS } from './theme'

export const Root: React.FC = () => (
  <>
    <Composition id="Launch" component={Launch} durationInFrames={LAUNCH_FRAMES} fps={FPS} width={1920} height={1080} />
    <Composition id="Walkthrough" component={Walkthrough} durationInFrames={WALK_FRAMES} fps={FPS} width={1920} height={1080} />
    <Composition id="Hero" component={Hero} durationInFrames={HERO_FRAMES} fps={HERO_FPS} width={HERO_W} height={HERO_H} />
  </>
)
