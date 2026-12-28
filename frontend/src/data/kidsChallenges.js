/**
 * kidsChallenges.js
 *
 * Static definitions for the three daily movement challenges inside
 * Daily Activities.
 *
 * Rules:
 *   - 5 pending coins per challenge per local calendar day (once only).
 *   - Timer counts down only while the tab is visible (Page Visibility API).
 *   - No camera, microphone, or location is used at any point.
 *   - The child is explicitly told to put the device down and move away.
 *
 * Fields:
 *   id          {string}  — stable key used in localStorage coin-dedup
 *   label       {string}  — short display name
 *   emoji       {string}  — decorative emoji shown on the card
 *   durationSec {number}  — countdown duration in seconds (60–120)
 *   instruction {string}  — what the child should do (shown before & during timer)
 *   readyLine   {string}  — the "get ready" line shown on the READY screen
 *   doneLine    {string}  — celebration line shown on the DONE screen
 *   color       {string}  — CSS hex for card accent (text + ring)
 *   bgColor     {string}  — CSS hex for card background
 */

const kidsChallenges = [
  {
    id:          'challenge-dance',
    label:       'Dance Break',
    emoji:       '🕺',
    durationSec: 90,
    instruction: 'Put the phone down, play your favourite song, and dance for 1½ minutes!',
    readyLine:   'Find your space, then press Start!',
    doneLine:    'Amazing dancer! 🎉',
    color:       '#7C3AED',
    bgColor:     '#F5F3FF',
  },
  {
    id:          'challenge-stretch',
    label:       'Stretch & Breathe',
    emoji:       '🧘',
    durationSec: 60,
    instruction: 'Put the phone down. Reach your arms up high, then touch your toes. Keep stretching for 1 minute!',
    readyLine:   'Stand up and find some space!',
    doneLine:    'Wonderful stretch! 🌟',
    color:       '#059669',
    bgColor:     '#ECFDF5',
  },
  {
    id:          'challenge-march',
    label:       'March in Place',
    emoji:       '🥁',
    durationSec: 120,
    instruction: 'Put the phone down and march on the spot — lift those knees high for 2 minutes!',
    readyLine:   'Stand up tall and get ready to march!',
    doneLine:    'You marched like a champion! 🏆',
    color:       '#D97706',
    bgColor:     '#FFFBEB',
  },
];

export default kidsChallenges;
