import unittest
from hedin import angle
from review import differences, observations


class ReviewTests(unittest.TestCase):
    def test_geometry(self):
        self.assertEqual(angle((1,0,0),(0,0,0),(0,0,1)),90)
        self.assertIsNone(angle((1,0,0),(1,0,0),(0,0,1)))

    def test_reference(self):
        frames=[dict(seconds=t,angles={'knee':90+t}) for t in (0,1,2)]
        reference=[dict(seconds=t,angles={'knee':90+t}) for t in (0,2,4)]
        self.assertEqual([x[-1] for x in differences(frames,reference)],[0,-1,-2])

    def test_order(self):
        frames=[dict(seconds=t,objects=[dict(label=k,zone='inside')]) for t,k in enumerate('bbbaaabbb')]
        self.assertEqual([x[1] for x in observations(frames,['a','b','c'])],['check_order','observed','observed','unconfirmed'])

    def test_outside_and_flicker(self):
        frames=[dict(seconds=t,objects=[dict(label='tool',zone='inside' if t%2 else None)]) for t in range(10)]
        self.assertEqual(list(observations(frames,['tool'])),[(None,'unconfirmed','tool',None)])
