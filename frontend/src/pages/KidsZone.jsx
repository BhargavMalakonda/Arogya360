/**
 * KidsZone.jsx  — "Arogya Play"
 *
 * Route: /kids-zone  (unchanged in App.jsx)
 *
 * uid is read from AuthContext and passed to every progress function and
 * child component so all localStorage keys are scoped per user.
 *
 * Reward wiring:
 *   XP    — games, quizzes, stories: once per item id per local day.
 *   Coins — daily activities only, 5 each, stored pending.
 *
 * Game-time limit:
 *   useGameTimer runs only while activeModule === 'game'.
 *   It counts seconds while the tab is visible.
 *   isLocked + remainingSeconds are passed to HealthGame which shows
 *   the lock screen and countdown pill.
 */

import React, { useState } from 'react';
import { useAuth } from '../context/AuthContext';
import ArogyaPlayMenu from '../components/kids/ArogyaPlayMenu';
import HealthGame from '../components/kids/HealthGame';
import HealthQuiz from '../components/kids/HealthQuiz';
import HealthStory from '../components/kids/HealthStory';
import HealthActivity from '../components/kids/HealthActivity';
import ArogyaPlayHeader from '../components/kids/ArogyaPlayHeader';
import ArogyaXPCard from '../components/kids/ArogyaXPCard';
import { addXp } from '../lib/kidsProgress';
import { useGameTimer } from '../hooks/useGameTimer';

const MODULES = {
  MENU:     'menu',
  GAME:     'game',
  QUIZ:     'quiz',
  STORY:    'story',
  ACTIVITY: 'activity',
};

const KidsZone = () => {
  const { user } = useAuth();
  const uid = user?.uid || 'guest';

  const [activeModule, setActiveModule]             = useState(MODULES.MENU);
  const [moduleKey, setModuleKey]                   = useState(0);
  const [progressRefreshKey, setProgressRefreshKey] = useState(0);

  // Tracks whether a game is actively in PLAYING phase (not list or score).
  // HealthGame calls onPlayingChange to report its phase changes.
  const [gameIsPlaying, setGameIsPlaying] = useState(false);

  // ── Game-time timer — ticks only while a game is in PLAYING phase ─────────
  const { isLocked, remainingSeconds } = useGameTimer({
    uid,
    active: activeModule === MODULES.GAME && gameIsPlaying,
  });

  const openModule = (moduleId) => setActiveModule(moduleId);

  const handleBack = () => {
    setGameIsPlaying(false);
    setActiveModule(MODULES.MENU);
    setModuleKey((k) => k + 1);
  };

  const handleXpEarned = (itemId, category, points) => {
    const { awarded } = addXp(uid, itemId, category, points);
    if (awarded) setProgressRefreshKey((k) => k + 1);
  };

  const handleCoinEarned = () => {
    setProgressRefreshKey((k) => k + 1);
  };

  return (
    <div
      className="min-h-screen w-full page-enter"
      style={{
        background: '#FAF8F5',
        fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif',
      }}
    >
      <div className="max-w-[430px] mx-auto px-4 pt-5 pb-32">

        {activeModule === MODULES.MENU && (
          <ArogyaPlayHeader
            uid={uid}
            user={user}
            refreshKey={progressRefreshKey}
            onApprove={() => setProgressRefreshKey((k) => k + 1)}
          />
        )}

        {activeModule === MODULES.MENU && (
          <div className="mt-4">
            <ArogyaXPCard uid={uid} refreshKey={progressRefreshKey} />
          </div>
        )}

        <div className={activeModule === MODULES.MENU ? 'mt-6' : 'mt-2'}>

          {activeModule === MODULES.MENU && (
            <ArogyaPlayMenu
              uid={uid}
              onSelect={openModule}
              activityRefreshKey={progressRefreshKey}
            />
          )}

          {/* Privacy line — home only */}
          {activeModule === MODULES.MENU && (
            <p
              className="text-center pt-4 pb-2"
              style={{ fontSize: 11, color: '#9CA3AF', lineHeight: 1.5 }}
            >
              🔒 Designed with children's privacy in mind
            </p>
          )}

          {activeModule === MODULES.GAME && (
            <HealthGame
              key={`game-${moduleKey}`}
              onBack={handleBack}
              onXpEarned={handleXpEarned}
              isLocked={isLocked}
              remainingSeconds={remainingSeconds}
              onPlayingChange={setGameIsPlaying}
            />
          )}

          {activeModule === MODULES.QUIZ && (
            <HealthQuiz
              key={`quiz-${moduleKey}`}
              onBack={handleBack}
              onXpEarned={handleXpEarned}
            />
          )}

          {activeModule === MODULES.STORY && (
            <HealthStory
              key={`story-${moduleKey}`}
              uid={uid}
              onBack={handleBack}
              onXpEarned={handleXpEarned}
            />
          )}

          {activeModule === MODULES.ACTIVITY && (
            <HealthActivity
              key={`activity-${moduleKey}`}
              uid={uid}
              onBack={handleBack}
              onCoinEarned={handleCoinEarned}
            />
          )}

        </div>
      </div>
    </div>
  );
};

export default KidsZone;
