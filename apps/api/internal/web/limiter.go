package web

import (
	"sync"
	"time"
)

// limiter allows a number of events in any period of time. It covers all users together, so
// it limits the total cost, and can't be avoided by pretending to be someone else.
type limiter struct {
	mu     sync.Mutex
	limit  int
	period time.Duration
	recent []time.Time
	now    func() time.Time
}

func newLimiter(limit int, period time.Duration) *limiter {
	return &limiter{limit: limit, period: period, now: time.Now}
}

func (l *limiter) allow() bool {
	l.mu.Lock()
	defer l.mu.Unlock()
	now := l.now()
	for len(l.recent) > 0 && now.Sub(l.recent[0]) >= l.period {
		l.recent = l.recent[1:]
	}
	if len(l.recent) >= l.limit {
		return false
	}
	l.recent = append(l.recent, now)
	return true
}
