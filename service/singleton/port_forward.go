package singleton

import (
	"cmp"
	"fmt"
	"log"
	"net"
	"slices"
	"sync"

	"github.com/nezhahq/nezha/model"
	"github.com/nezhahq/nezha/pkg/utils"
)

var PortForwardTunnelHook func(serverID uint64, targetHost string, conn net.Conn) error

type PortForwardClass struct {
	class[uint64, *model.PortForward]

	listeners   map[uint64]net.Listener
	listenersMu sync.Mutex
}

func NewPortForwardClass() *PortForwardClass {
	pfc := &PortForwardClass{
		class: class[uint64, *model.PortForward]{
			list: make(map[uint64]*model.PortForward),
		},
		listeners: make(map[uint64]net.Listener),
	}

	var rules []model.PortForward
	DB.Find(&rules)
	for _, rule := range rules {
		inner := rule
		pfc.list[inner.ID] = &inner
	}
	pfc.sortList()

	// Start listeners for enabled rules
	for _, rule := range pfc.list {
		if rule.Enabled {
			pfc.startListener(rule)
		}
	}

	return pfc
}

func (c *PortForwardClass) Update(p *model.PortForward) {
	c.listMu.Lock()
	old, ok := c.list[p.ID]
	c.list[p.ID] = p
	c.listMu.Unlock()

	c.listenersMu.Lock()
	defer c.listenersMu.Unlock()

	// If there was an old rule and the port or status changed, stop the listener
	if ok {
		if old.Enabled && (!p.Enabled || old.ListenPort != p.ListenPort) {
			if l, found := c.listeners[old.ID]; found {
				l.Close()
				delete(c.listeners, old.ID)
			}
		}
	}

	// Start listener if enabled
	if p.Enabled {
		if _, found := c.listeners[p.ID]; !found {
			c.startListenerLocked(p)
		}
	}

	c.sortList()
}

func (c *PortForwardClass) Delete(idList []uint64) {
	c.listMu.Lock()
	for _, id := range idList {
		delete(c.list, id)
	}
	c.listMu.Unlock()

	c.listenersMu.Lock()
	defer c.listenersMu.Unlock()

	for _, id := range idList {
		if l, found := c.listeners[id]; found {
			l.Close()
			delete(c.listeners, id)
		}
	}

	c.sortList()
}

func (c *PortForwardClass) startListener(p *model.PortForward) {
	c.listenersMu.Lock()
	defer c.listenersMu.Unlock()
	c.startListenerLocked(p)
}

func (c *PortForwardClass) startListenerLocked(p *model.PortForward) {
	addr := fmt.Sprintf(":%d", p.ListenPort)
	l, err := net.Listen("tcp", addr)
	if err != nil {
		log.Printf("NEZHA>> PortForward: failed to listen on %s: %v", addr, err)
		return
	}
	c.listeners[p.ID] = l
	log.Printf("NEZHA>> PortForward: listening on %s for rule %d (%s)", addr, p.ID, p.Name)

	go func(listener net.Listener, ruleID uint64) {
		for {
			conn, err := listener.Accept()
			if err != nil {
				// Listener was closed
				break
			}
			go func(conn net.Conn) {
				defer conn.Close()

				rule, ok := c.Get(ruleID)
				if !ok || !rule.Enabled {
					return
				}

				hook := PortForwardTunnelHook
				if hook == nil {
					log.Printf("NEZHA>> PortForward: tunnel hook not set")
					return
				}

				if err := hook(rule.ServerID, rule.TargetHost, conn); err != nil {
					log.Printf("NEZHA>> PortForward error for rule %d: %v", rule.ID, err)
				}
			}(conn)
		}
	}(l, p.ID)
}

func (c *PortForwardClass) sortList() {
	c.listMu.RLock()
	defer c.listMu.RUnlock()

	sortedList := utils.MapValuesToSlice(c.list)
	slices.SortFunc(sortedList, func(a, b *model.PortForward) int {
		return cmp.Compare(a.ID, b.ID)
	})

	c.sortedListMu.Lock()
	defer c.sortedListMu.Unlock()
	c.sortedList = sortedList
}
